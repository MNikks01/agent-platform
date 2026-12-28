import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';

/** A real Prometheus and a real Loki, filled with the past of one case. */
const PROMETHEUS =
  'prom/prometheus:v3.16.0@sha256:e04987641b57704f408e31f6373ba4138ecf27cb4a165d24aabb6c38fddd0f06';
const LOKI =
  'grafana/loki:3.7.11@sha256:4c86f2ad5003304c8da84d29da2279b04eb999d716f8089c88e4fa4a44b0781e';
const SCRAPE_SECONDS = 15;
const BOUNDS = [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10];
const run = promisify(execFile);

/** Times are minutes from the beginning of the second of two hours. */
type Value = (minute: number) => number | undefined;
type Labels = Record<string, string>;

export interface Metric {
  name: string;
  type: 'gauge' | 'counter' | 'histogram';
  help?: string;
  series: {
    labels: Labels;
    /** The value itself, the rate per second, or the usual time in seconds. */
    value: Value;
    /** Only for histograms: requests per second. */
    traffic?: Value;
  }[];
}
export interface LogStream {
  labels: Labels;
  /** Lines written in this minute. */
  lines: (minute: number) => string[];
}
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

async function until(what: string, isTrue: () => Promise<boolean>): Promise<void> {
  const deadline = Date.now() + 60_000;
  while (!(await isTrue())) {
    if (Date.now() > deadline) throw new Error(`Waited too long for ${what}`);
    await delay(200);
  }
}
const untilReady = (url: string) =>
  until(url, () =>
    fetch(url).then(
      (response) => response.ok,
      () => false, // Not listening yet.
    ),
  );

/** Lines with their time in seconds, oldest first. */
export interface LogHistory {
  labels: Record<string, string>;
  entries: [time: number, line: string][];
}

function createContainers() {
  const names: string[] = [];
  const stop = async (): Promise<void> => {
    if (names.length) await run('docker', ['rm', '--force', ...names]);
  };
  return {
    stop,
    start: async (port: number, args: string[]) => {
      const name = `incident-${randomUUID()}`;
      names.push(name);
      await run('docker', ['run', '-d', '--name', name, '-p', `127.0.0.1::${port}`, ...args]);
      const { stdout } = await run('docker', ['port', name, String(port)]);
      return `http://${stdout.trim().split('\n')[0]!}`;
    },
    explain: async (cause: unknown): Promise<never> => {
      const logs = await Promise.all(names.map((name) => run('docker', ['logs', name])));
      const said = logs.map(({ stdout, stderr }) => `${stdout}${stderr}`.slice(-2_000)).join('\n');
      await stop();
      throw new Error(`The systems did not start. They said:\n${said}`, { cause });
    },
  };
}
type Containers = ReturnType<typeof createContainers>;

async function startLoki(containers: Containers, streams: LogHistory[]): Promise<string> {
  const url = await containers.start(3100, [
    ...[LOKI, '-config.file=/etc/loki/local-config.yaml', '-ingester.min-ready-duration=0s'],
  ]);
  await untilReady(`${url}/ready`);
  const body = {
    streams: streams
      .filter(({ entries }) => entries.length)
      .map(({ labels, entries }) => ({
        stream: labels,
        values: entries.map(([time, line]) => [`${Math.round(time * 1000)}000000`, line]),
      })),
  };
  const response = await fetch(`${url}/loki/api/v1/push`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`Loki refused the lines: ${await response.text()}`);
  // It looks for old lines only in its store, so they have to be written there first.
  await fetch(`${url}/flush`, { method: 'POST' });
  for (const { stream, values } of body.streams) {
    const query = new URLSearchParams({
      query: `{${labelText(stream)}}`,
      start: values[0]![0]!,
      end: String(BigInt(values[0]![0]!) + 1_000_000_000n),
    });
    await until(`the first line of {${labelText(stream)}}`, async () => {
      const answer = await fetch(`${url}/loki/api/v1/query_range?${query.toString()}`);
      const { data } = (await answer.json()) as { data: { result: unknown[] } };
      return data.result.length > 0;
    });
  }
  return url;
}

export async function startLogs(streams: LogHistory[]) {
  const containers = createContainers();
  const url = await startLoki(containers, streams).catch(containers.explain);
  return { url, stop: containers.stop };
}

export async function startSystems(test: { metrics: Metric[]; logs?: LogStream[] }) {
  const end = Math.floor(Date.now() / 1000);
  const containers = createContainers();
  const folder = await mkdtemp(join(tmpdir(), 'incident-'));
  // Prometheus runs as another user. On Linux it could not open a folder that only we may read.
  await chmod(folder, 0o755);
  const stop = async () => {
    await containers.stop();
    await rm(folder, { recursive: true, force: true });
  };

  const startPrometheus = async () => {
    await writeFile(join(folder, 'seed.txt'), openMetrics(test.metrics, end));
    const script =
      'promtool tsdb create-blocks-from openmetrics /seed/seed.txt /prometheus >/dev/null && ' +
      ': > /tmp/empty.yml && ' +
      'exec prometheus --config.file=/tmp/empty.yml --storage.tsdb.path=/prometheus';
    const url = await containers.start(9090, [
      ...['-v', `${folder}:/seed:ro`, '--entrypoint', 'sh', PROMETHEUS, '-c', script],
    ]);
    await untilReady(`${url}/-/ready`);
    return url;
  };
  const history = test.logs?.map(({ labels, lines }) => ({
    labels,
    entries: Array.from({ length: 120 }, (_, i) => i - 60).flatMap((minute) =>
      lines(minute).map((line, index): [number, string] => [
        end - 3_600 + minute * 60 + index / 2,
        line,
      ]),
    ),
  }));
  const [prometheus, loki] = await Promise.all([
    startPrometheus(),
    history && startLoki(containers, history),
  ]).catch(containers.explain);
  return { prometheus, loki, end, stop };
}
