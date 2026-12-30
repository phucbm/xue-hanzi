import { LangfuseSpanProcessor } from "@langfuse/otel";
import { NodeTracerProvider } from "@opentelemetry/sdk-trace-node";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { langfuseExporter } from "@/lib/langfuseExporter";

/**
 * One processor per isolate. This file can be evaluated twice (Next's instrumentation hook and the AI route), and only
 * the first tracer provider registers: the route must flush that one, as a Worker runs no flush timer afterwards.
 */
function createSpanProcessor(): LangfuseSpanProcessor {
  const processor = new LangfuseSpanProcessor({ exporter: langfuseExporter() });
  new NodeTracerProvider({
    resource: resourceFromAttributes({
      "service.name": process.env.APP_ENV ?? "development",
    }),
    spanProcessors: [processor],
  }).register();
  return processor;
}

const shared = globalThis as { langfuseSpanProcessor?: LangfuseSpanProcessor };

export const langfuseSpanProcessor = (shared.langfuseSpanProcessor ??= createSpanProcessor());
