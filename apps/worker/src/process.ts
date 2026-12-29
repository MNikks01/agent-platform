import type { Logger } from '@platform/observability';
import { createServer, type Server } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';

const PROBE_TIMEOUT_MS = 2_000;

/** Repeats a task until the signal. One failure is logged and the next round tries again. */
export async function every(
  { name, ms, log, stop }: { name: string; ms: number; log: Logger; stop: AbortSignal },
  task: () => Promise<unknown>,
): Promise<void> {
  while (!stop.aborted) {
    await task().catch((err: unknown) => log.error({ err, task: name }, 'background task failed'));
    await delay(ms, undefined, { signal: stop }).catch(() => undefined);
  }
}

/** `/health/live`: the process runs. Anything else: its dependencies answer too. */
export function serveHealth(
  { host, port, log }: { host: string; port: number; log: Logger },
  dependencies: () => Promise<unknown>,
): Server {
  const probe = async (url: string | undefined) => {
    if (url === '/health/live') return;
    const timeout = delay(PROBE_TIMEOUT_MS, undefined, { ref: false }).then(() => {
      throw new Error('Probe timed out');
    });
    await Promise.race([dependencies(), timeout]);
  };
  const server = createServer((request, response) => {
    probe(request.url).then(
      () => response.writeHead(200).end('ok'),
      (err: unknown) => {
        log.error({ err }, 'not ready');
        response.writeHead(503).end('unavailable');
      },
    );
  });
  return server.listen(port, host);
}

/** Stops once, on a signal or an error nobody caught, and at the latest after `timeoutMs`. */
export function stopOnSignal(
  { log, timeoutMs }: { log: Logger; timeoutMs: number },
  stop: () => Promise<unknown>,
): void {
  let stopping = false;
  const shutdown = async (reason: string, exitCode: number) => {
    if (stopping) return;
    stopping = true;
    log.info({ reason }, 'shutting down');
    setTimeout(() => process.exit(1), timeoutMs).unref();
    await stop();
    process.exit(exitCode);
  };
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.once(signal, () => void shutdown(signal, 0));
  }
  process.once('uncaughtException', (err) => {
    log.fatal({ err }, 'uncaught exception');
    void shutdown('uncaughtException', 1);
  });
}
