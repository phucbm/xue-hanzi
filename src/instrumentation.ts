import { LangfuseSpanProcessor } from "@langfuse/otel";
import { NodeTracerProvider } from "@opentelemetry/sdk-trace-node";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { langfuseExporter } from "@/lib/langfuseExporter";

export const langfuseSpanProcessor = new LangfuseSpanProcessor({ exporter: langfuseExporter() });

const tracerProvider = new NodeTracerProvider({
  resource: resourceFromAttributes({
    "service.name": process.env.APP_ENV ?? "development",
  }),
  spanProcessors: [langfuseSpanProcessor],
});

tracerProvider.register();
