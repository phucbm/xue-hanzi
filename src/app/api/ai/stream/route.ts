import { NextRequest } from "next/server";
import { after } from "next/server";
import { appDb } from "@/lib/appDb";
import { clientIp } from "@/lib/clientIp";
import template from "../../../../../public/prompts/word-analysis.md";
import { IP_DAILY_LIMIT, AI_WINDOW_MS } from "@/lib/aiConstants";
import { isAllowedModel, isPaidModel, getDefaultModel } from "@/lib/aiModels";
import { isAuthedRequest } from "@/lib/session";
import { observe, propagateAttributes, setActiveTraceIO, LangfuseOtelSpanAttributes } from "@langfuse/tracing";
import { context, trace } from "@opentelemetry/api";
import { langfuseSpanProcessor } from "@/instrumentation";
import { wordEntries } from "@/core/server-dictionary";
import { wordKey } from "@/core/types";
import { dictDb } from "@/lib/dictDb";
import { cut } from "@/lib/dictRoute";
import { buildDictContext } from "@/lib/dictContext";
import { saveAiExplanation } from "@/lib/saveAiExplanation";

const AI_API_URL = "https://openrouter.ai/api/v1/chat/completions";


function extractTextFromSseChunk(chunk: string): string {
  let text = "";
  for (const line of chunk.split("\n")) {
    if (!line.startsWith("data: ")) continue;
    const data = line.slice(6).trim();
    if (!data || data === "[DONE]") continue;
    try {
      const obj = JSON.parse(data);
      const content = obj.choices?.[0]?.delta?.content;
      if (content) text += content;
    } catch {
      // malformed SSE line
    }
  }
  return text;
}

const handler = async (req: NextRequest) => {
  const ip = clientIp(req);
  const body = await req.json();
  const requestedModel = body.modelId as string | undefined;
  const authed = isAuthedRequest(req);
  if (isPaidModel(requestedModel) && !authed) {
    return new Response("Cần đăng nhập để dùng model trả phí.", { status: 401 });
  }
  const resolvedModel = (isAllowedModel(requestedModel) ? requestedModel : null) ?? getDefaultModel(authed).id;

  // capture observe()'s root span BEFORE propagateAttributes nests further
  const rootCtx = context.active();
  const rootSpan = trace.getActiveSpan();

  return propagateAttributes(
    {
      traceName: "word-analysis",
      userId: authed ? "owner" : "visitor",
      sessionId: `ip:${ip}`,
      tags: ["word-analysis"],
      metadata: { ip, model: resolvedModel },
    },
    () => handleStream(req, body, resolvedModel, ip, authed, rootCtx, rootSpan)
  );
};

const handleStream = async (
  req: NextRequest,
  body: Record<string, unknown>,
  resolvedModel: string,
  ip: string,
  authed: boolean,
  rootCtx: ReturnType<typeof context.active>,
  rootSpan: ReturnType<typeof trace.getActiveSpan>
) => {
  const key = process.env.OPENROUTER_API_KEY;

  if (!key) {
    return new Response("AI chưa được cấu hình.", { status: 503 });
  }

  // The answer is saved for everyone, so the prompt holds nothing a caller wrote: the word must be in the dictionary,
  // its facts are read here, and recent words are Chinese words only.
  const sent = body.word ?? body.simp; // `simp`: a page opened before 3.1.1
  const word = typeof sent === "string" ? cut(sent.trim()) : "";
  if (!word) {
    return new Response("Dữ liệu không hợp lệ.", { status: 400 });
  }
  const entry = (await wordEntries(dictDb(), word)).find((e) => wordKey(e) === word);
  if (!entry) {
    return new Response("Từ này không có trong từ điển.", { status: 400 });
  }
  const { simp, trad } = entry;
  const recentWords = (Array.isArray(body.recentWords) ? body.recentWords : []).filter(
    (w): w is string => typeof w === "string" && /^\p{Script=Han}{1,12}$/u.test(w)
  );


  const db = appDb();
  if (db && !authed) {
    const cutoff = new Date(Date.now() - AI_WINDOW_MS).toISOString();
    const result = await db.execute({
      sql: "SELECT COUNT(*) as count FROM ai_usage_log WHERE user_id = ? AND called_at > ?",
      args: [`ip:${ip}`, cutoff],
    });
    const count = (result.rows[0] as Record<string, unknown>).count as number;
    if (count >= IP_DAILY_LIMIT) {
      return new Response(
        `Đã dùng hết ${IP_DAILY_LIMIT} lượt AI hôm nay. Vui lòng thử lại sau 24 giờ.`,
        { status: 429 }
      );
    }
    await db.execute({
      sql: "INSERT INTO ai_usage_log (id, user_id, called_at) VALUES (?, ?, ?)",
      args: [crypto.randomUUID(), `ip:${ip}`, new Date().toISOString()],
    });
  }

  const tradLine = trad && trad !== simp ? `\n- Traditional: ${trad}` : "";
  const recentWordsBlock =
    recentWords.length > 0
      ? `Người dùng đã tra cứu các từ này gần đây: ${recentWords.filter((w) => w !== simp).slice(0, 15).join(", ")}\nNếu tự nhiên và không gượng, ưu tiên dùng trong câu ví dụ. Không bắt buộc.`
      : "";
  const prompt = template
    .replace(/\{\{simp\}\}/g, simp)
    .replace(/\{\{trad\}\}/g, trad || simp)
    .replace(/\{\{trad_line\}\}/g, tradLine)
    .replace(/\{\{dict_context\}\}/g, () => buildDictContext(entry))
    .replace(/\{\{recent_words\}\}/g, recentWordsBlock);

  // mark as generation so Langfuse populates model column
  trace.getActiveSpan()?.setAttribute(LangfuseOtelSpanAttributes.OBSERVATION_TYPE, "generation");
  trace.getActiveSpan()?.setAttribute(LangfuseOtelSpanAttributes.OBSERVATION_MODEL, resolvedModel);

  const upstream = await fetch(AI_API_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${key}`,
    },
    body: JSON.stringify({
      model: resolvedModel,
      stream: true,
      temperature: 0,
      max_tokens: 16384,
      messages: [{ role: "user", content: prompt }],
    }),
  });

  if (!upstream.ok) {
    trace.getActiveSpan()?.end();
    const err = await upstream.text();
    return new Response(`Lỗi từ AI (${upstream.status}): ${err}`, { status: 502 });
  }

  const [clientStream, captureStream] = upstream.body!.tee();

  const capturePromise = (async () => {
    const reader = captureStream.getReader();
    const decoder = new TextDecoder();
    // Parsed once, whole: a chunk can end in the middle of a line.
    let raw = "";
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        raw += decoder.decode(value, { stream: true });
      }
    } finally {
      // set input+output together on root span to avoid partial overwrites
      context.with(rootCtx, () => {
        setActiveTraceIO({ input: prompt, output: extractTextFromSseChunk(raw) });
        rootSpan?.end();
      });
    }
    return raw;
  })();

  after(async () => {
    const raw = await capturePromise;
    const content = extractTextFromSseChunk(raw);
    // Only a finished answer is kept
    if (db && content && /"finish_reason":\s*"stop"/.test(raw)) {
      await saveAiExplanation(db, { simp, content, model: resolvedModel, replace: authed }).catch((e) =>
        console.error("Saving the AI answer failed:", e instanceof Error ? e.message : String(e))
      );
    }
    await langfuseSpanProcessor.forceFlush();
  });

  return new Response(clientStream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
      "X-AI-Model": resolvedModel,
    },
  });
};

export const POST = observe(handler, {
  name: "word-analysis",
  endOnExit: false,
});
