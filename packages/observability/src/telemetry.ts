import { FastifyOtelInstrumentation } from '@fastify/otel';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http';
import { IORedisInstrumentation } from '@opentelemetry/instrumentation-ioredis';
import { PgInstrumentation } from '@opentelemetry/instrumentation-pg';
import { RuntimeNodeInstrumentation } from '@opentelemetry/instrumentation-runtime-node';
import { startNodeSdk } from '@opentelemetry/sdk-node';
import { BatchSpanProcessor, type SpanProcessor } from '@opentelemetry/sdk-trace';
import { register } from 'node:module';
import { basename, dirname } from 'node:path';
import { redactUrl } from './redact.ts';

// Loaded with `node --import`, before application code, so libraries are patched as they load.
// Telemetry is off unless OTEL_EXPORTER_OTLP_ENDPOINT is set; the other OTEL_* variables apply.

/** Instrumentations record raw URLs. This strips one-time tokens before a span is exported. */
export const urlRedactor: SpanProcessor = {
  onStart(span) {
    for (const key of ['url.path', 'url.full', 'http.url', 'http.target']) {
      const value = span.attributes[key];
      if (typeof value === 'string') span.setAttribute(key, redactUrl(value));
    }
    if (span.attributes['url.query'] !== undefined) span.setAttribute('url.query', '[redacted]');
  },
  onEnd() {},
  shutdown: () => Promise.resolve(),
  forceFlush: () => Promise.resolve(),
};

/** apps/worker/src/main.ts reports as platform-worker. */
const defaultName = () => `platform-${basename(dirname(dirname(process.argv[1] ?? '')))}`;

function start() {
  // eslint-disable-next-line @typescript-eslint/no-deprecated -- OpenTelemetry offers no hook for the replacement yet
  register('@opentelemetry/instrumentation/hook.mjs', import.meta.url);
  return startNodeSdk({
    resourceAttributes: { 'service.name': process.env.OTEL_SERVICE_NAME ?? defaultName() },
    spanProcessors: [urlRedactor, new BatchSpanProcessor({ exporter: new OTLPTraceExporter() })],
    instrumentations: [
      new HttpInstrumentation({
        ignoreIncomingRequestHook: (request) => request.url?.startsWith('/health/') ?? false,
      }),
      new FastifyOtelInstrumentation({ registerOnInitialization: true, instrumentHooks: false }),
      new PgInstrumentation({ requireParentSpan: true }),
      new IORedisInstrumentation({ requireParentSpan: true }),
      new RuntimeNodeInstrumentation(),
    ],
  });
}

const sdk = process.env.OTEL_EXPORTER_OTLP_ENDPOINT ? start() : undefined;

/** Flushes buffered spans and metrics. */
export async function stopTelemetry(): Promise<void> {
  await sdk?.shutdown();
}
