import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import type { IncidentCase, Metric } from './incident-cases.ts';

/** A real Prometheus and a real Loki, filled with the past of one case. */
const PROMETHEUS =
  'prom/prometheus:v3.16.0@sha256:e04987641b57704f408e31f6373ba4138ecf27cb4a165d24aabb6c38fddd0f06';
const LOKI =
  'grafana/loki:3.7.11@sha256:4c86f2ad5003304c8da84d29da2279b04eb999d716f8089c88e4fa4a44b0781e';
const SCRAPE_SECONDS = 15;
const BOUNDS = [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10];
const run = promisify(execFile);

const labelText = (labels: Record<string, string>) =>
  Object.entries(labels)
    .map(([name, value]) => `${name}=${JSON.stringify(value)}`)
    .join(',');

/** Samples in the format that `promtool` imports. The incident's hour ends at `end`. */
export function openMetrics(metrics: Metric[], end: number): string {
  const lines: string[] = [];
  const samples = 7_200 / SCRAPE_SECONDS;
  for (const { name, type, series } of metrics) {
    lines.push(`# TYPE ${name} ${type}`);
    for (const { labels, value, traffic } of series) {
      const totals = new Map<string, number>();
      const add = (key: string, amount: number) => {
        const total = (totals.get(key) ?? 0) + amount;
        totals.set(key, total);
        return total;
      };
      for (let i = 0; i <= samples; i++) {
        const time = end - 7_200 + i * SCRAPE_SECONDS;
        const minute = (i * SCRAPE_SECONDS) / 60 - 60;
        const now = value(minute);
        if (now === undefined) continue;
        if (type === 'gauge') lines.push(`${name}{${labelText(labels)}} ${now} ${time}`);
        else if (type === 'counter') {
          const total = add('', now * SCRAPE_SECONDS);
          lines.push(`${name}_total{${labelText(labels)}} ${total} ${time}`);
        } else {
          const count = (traffic?.(minute) ?? 1) * SCRAPE_SECONDS;
          // Times spread around the usual one, a few of them much longer.
          for (const bound of BOUNDS) {
            const total = add(`${bound}`, count * (1 - Math.exp(-bound / now)));
            const le = Number.isInteger(bound) ? `${bound}.0` : `${bound}`;
            lines.push(`${name}_bucket{${labelText({ ...labels, le })}} ${total} ${time}`);
          }
          const total = add('+Inf', count);
          lines.push(`${name}_bucket{${labelText({ ...labels, le: '+Inf' })}} ${total} ${time}`);
          lines.push(`${name}_count{${labelText(labels)}} ${total} ${time}`);
          lines.push(`${name}_sum{${labelText(labels)}} ${add('sum', count * now)} ${time}`);
        }
      }
    }
  }
  return `${lines.join('\n')}\n# EOF\n`;
}

async function untilReady(url: string): Promise<void> {
  const deadline = Date.now() + 60_000;
  for (;;) {
    const ready = await fetch(url).then(
      (response) => response.ok,
      () => false, // Not listening yet.
    );
    if (ready) return;
    if (Date.now() > deadline) throw new Error(`${url} did not become ready`);
    await delay(200);
  }
}

export async function startSystems(test: Pick<IncidentCase, 'metrics' | 'logs'>) {
  const end = Math.floor(Date.now() / 1000);
  const folder = await mkdtemp(join(tmpdir(), 'incident-'));
  // Prometheus runs as another user. On Linux it could not open a folder that only we may read.
  await chmod(folder, 0o755);
  const containers: string[] = [];
  const start = async (port: number, args: string[]) => {
    const name = `incident-${randomUUID()}`;
    containers.push(name);
    await run('docker', ['run', '-d', '--name', name, '-p', `127.0.0.1::${port}`, ...args]);
    const { stdout } = await run('docker', ['port', name, String(port)]);
    return `http://${stdout.trim().split('\n')[0]!}`;
  };
  const stop = async () => {
    if (containers.length) await run('docker', ['rm', '--force', ...containers]);
    await rm(folder, { recursive: true, force: true });
  };

  const startPrometheus = async () => {
    await writeFile(join(folder, 'seed.txt'), openMetrics(test.metrics, end));
    const script =
      'promtool tsdb create-blocks-from openmetrics /seed/seed.txt /prometheus >/dev/null && ' +
      ': > /tmp/empty.yml && ' +
      'exec prometheus --config.file=/tmp/empty.yml --storage.tsdb.path=/prometheus';
    const url = await start(9090, [
      ...['-v', `${folder}:/seed:ro`, '--entrypoint', 'sh', PROMETHEUS, '-c', script],
    ]);
    await untilReady(`${url}/-/ready`);
    return url;
  };
  const startLoki = async (logs: NonNullable<IncidentCase['logs']>) => {
    const url = await start(3100, [
      ...[LOKI, '-config.file=/etc/loki/local-config.yaml', '-ingester.min-ready-duration=0s'],
    ]);
    await untilReady(`${url}/ready`);
    const streams = logs.map(({ labels, lines }) => ({
      stream: labels,
      values: Array.from({ length: 120 }, (_, i) => i - 60).flatMap((minute) =>
        lines(minute).map((line, index) => [
          `${(end - 3_600 + minute * 60) * 1000 + index * 500}000000`,
          line,
        ]),
      ),
    }));
    const response = await fetch(`${url}/loki/api/v1/push`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ streams: streams.filter(({ values }) => values.length) }),
    });
    if (!response.ok) throw new Error(`Loki refused the lines: ${await response.text()}`);
    return url;
  };

  try {
    const [prometheus, loki] = await Promise.all([
      startPrometheus(),
      test.logs && startLoki(test.logs),
    ]);
    return { prometheus, loki, end, stop };
  } catch (cause) {
    const logs = await Promise.all(containers.map((name) => run('docker', ['logs', name])));
    const said = logs.map(({ stdout, stderr }) => `${stdout}${stderr}`.slice(-2_000)).join('\n');
    await stop();
    throw new Error(`The systems did not start. They said:\n${said}`, { cause });
  }
}
