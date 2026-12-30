import { JsonTraceSerializer } from "@opentelemetry/otlp-transformer";
import type { SpanExporter } from "@opentelemetry/sdk-trace-node";

const SUCCESS = 0;
const FAILED = 1;

/**
 * Sends spans to Langfuse's OTLP endpoint with the platform's fetch: the default exporter sends through node:http,
 * from which nothing arrived on Workers. A failure is logged.
 */
export function langfuseExporter(): SpanExporter {
  const url = `${(process.env.LANGFUSE_BASE_URL ?? "https://cloud.langfuse.com").replace(/\/$/, "")}/api/public/otel/v1/traces`;
  const auth = Buffer.from(`${process.env.LANGFUSE_PUBLIC_KEY}:${process.env.LANGFUSE_SECRET_KEY}`).toString("base64");

  return {
    export(spans, done) {
      console.log("Langfuse export called", spans.length);
      const body = JsonTraceSerializer.serializeRequest(spans);
      fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Basic ${auth}` },
        body: body && new TextDecoder().decode(body),
        signal: AbortSignal.timeout(10_000),
      })
        .then(async (res) => {
          if (!res.ok) throw new Error(`Langfuse ${res.status}: ${await res.text()}`);
          console.log("Langfuse export ok", spans.length, spans[0]?.startTime?.[0], (await res.text()).slice(0, 200));
          done({ code: SUCCESS });
        })
        .catch((error) => {
          console.error("Langfuse export failed:", error instanceof Error ? error.message : String(error));
          done({ code: FAILED, error });
        });
    },
    shutdown: async () => {},
  };
}
