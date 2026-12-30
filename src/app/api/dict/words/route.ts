import { listEntries } from "@/core/server-dictionary";
import { dictDb } from "@/lib/dictDb";
import { cut, dictRoute } from "@/lib/dictRoute";

export const dynamic = "force-dynamic";

const MAX_WORDS = 500;

/** POST { words } → { [word]: entry } for lists: exact lookups, without nested entries. */
export function POST(req: Request) {
  return dictRoute(req, async () => {
    const body = await req.json().catch(() => null);
    const words: unknown = body?.words;
    if (!Array.isArray(words) || words.length > MAX_WORDS || !words.every((w) => typeof w === "string")) {
      return Response.json({ error: `words: cần một mảng tối đa ${MAX_WORDS} từ` }, { status: 400 });
    }
    return Response.json(await listEntries(dictDb(), (words as string[]).map(cut)));
  });
}
