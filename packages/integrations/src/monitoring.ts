import { ToolError } from '@platform/agent-runtime';
import type { LogQuery, MetricQuery, Monitoring, Point, Span } from '@platform/agents/shared';
import type { IntegrationKind } from '@platform/contracts';
import { z } from 'zod';
import type { Connection, Connections } from './connections.ts';
import { checkGithub } from './github.ts';
import { readJson, readSystem } from './http.ts';

const MAX_NAMES = 4_000;
const MAX_SERIES = 200;
const MAX_LABELS = 20;
const MAX_VALUES = 50;
/** Long enough to hold two samples when metrics are collected once a minute, with some to spare. */
const MIN_RATE_SECONDS = 240;

// Both languages read quoted text as Go does, which understands every escape JSON writes.
const quoted = (text: string) => JSON.stringify(text);
const selector = (where: MetricQuery['where']) =>
  `{${where.map(({ label, op, value }) => `${label}${op}${quoted(value)}`).join(',')}}`;

export function promql(query: MetricQuery, step: number): string {
  const { metric, measure, combine, where, by } = query;
  const window = `[${Math.max(MIN_RATE_SECONDS, 2 * step)}s]`;
  const grouped = (labels: string[]) => (labels.length ? ` by (${labels.join(', ')}) ` : '');
  switch (measure) {
    case 'value':
      return `${combine}${grouped(by)}(${metric}${selector(where)})`;
    case 'rate':
      return `${combine}${grouped(by)}(rate(${metric}${selector(where)}${window}))`;
    case 'p50':
    case 'p95':
    case 'p99': {
      const buckets = `rate(${metric}_bucket${selector(where)}${window})`;
      const quantile = Number(measure.slice(1)) / 100;
      return `histogram_quantile(${quantile}, sum${grouped(['le', ...by])}(${buckets}))`;
    }
  }
}

export const logql = ({ where, contains, matching }: LogQuery): string =>
  `${selector(where)}${contains && ` |= ${quoted(contains)}`}${matching ? ` |~ ${quoted(matching)}` : ''}`;

const names = z.array(z.string());
const matrix = z.object({
  result: z.array(
    z.object({
      metric: z.record(z.string(), z.string()),
      values: z.array(z.tuple([z.number(), z.string()])),
    }),
  ),
});
const streams = z.object({
  resultType: z.literal('streams'),
  // An entry may carry a third part with extra labels.
  result: z.array(
    z.object({ values: z.array(z.tuple([z.string(), z.string()]).rest(z.unknown())) }),
  ),
});

const seconds = ({ from, to }: Pick<Span, 'from' | 'to'>) => ({
  start: String(from),
  end: String(to),
});
const nanoseconds = (time: number) => `${Math.round(time * 1000)}000000`;
const nanoSpan = ({ from, to }: Pick<Span, 'from' | 'to'>) => ({
  start: nanoseconds(from),
  end: nanoseconds(to),
});

type Read = <T extends z.ZodType>(
  path: string,
  parameters: Record<string, string>,
  data: T,
) => Promise<z.output<T>>;

/** Asks a system the cheapest question that needs both the right address and a valid sign-in. */
export async function checkConnection(options: {
  kind: IntegrationKind;
  workspaceId: string;
  connection: Connection;
  isInternal: (address: string) => boolean;
  signal: AbortSignal;
}): Promise<void> {
  if (options.kind === 'github') return checkGithub(options);
  if (options.kind === 'kubernetes' || options.kind === 'kubernetes_changes') {
    // Every signed-in account may ask this, whatever else it may read.
    const path = '/apis/apps/v1';
    await readJson({ ...options, path, parameters: {} }, z.object({ kind: z.string() }));
    return;
  }
  const now = Math.floor(Date.now() / 1000);
  const [path, parameters] =
    options.kind === 'prometheus'
      ? ['/api/v1/labels', { ...seconds({ from: now - 300, to: now }), limit: '1' }]
      : ['/loki/api/v1/labels', nanoSpan({ from: now - 300, to: now })];
  // Loki leaves `data` out when it has no labels yet.
  await readSystem({ ...options, path, parameters }, names.optional());
}

/** Reads from the Prometheus and Loki that each workspace has connected. */
export function createMonitoring(options: {
  /** Asked for every call, so a removed connection stops working at once. */
  connections: (context: { workspaceId: string; userId: string }) => Promise<Connections>;
  isInternal: (address: string) => boolean;
}): Monitoring {
  const { connections, isInternal } = options;

  const open = async (
    kind: IntegrationKind,
    context: { workspaceId: string; userId: string; signal: AbortSignal },
  ): Promise<Read> => {
    const connection = (await connections(context))[kind];
    if (!connection) throw new ToolError('NOT_CONNECTED', 'the system is no longer connected');
    const { workspaceId, signal } = context;
    return (path, parameters, data) =>
      readSystem({ kind, workspaceId, connection, path, parameters, isInternal, signal }, data);
  };

  return {
    async connected(context) {
      const { prometheus, loki } = await connections(context);
      return { metrics: prometheus !== undefined, logs: loki !== undefined };
    },

    async metricNames(span, context) {
      const read = await open('prometheus', context);
      const found = await read(
        '/api/v1/label/__name__/values',
        { ...seconds(span), limit: String(MAX_NAMES) },
        names,
      );
      return found.slice(0, MAX_NAMES);
    },

    async series(query, span, context) {
      const read = await open('prometheus', context);
      const text = promql(query, span.step);
      const { result } = await read(
        '/api/v1/query_range',
        { query: text, ...seconds(span), step: String(span.step), limit: String(MAX_SERIES) },
        matrix,
      );
      return {
        query: text,
        series: result
          .slice(0, MAX_SERIES)
          .map(({ metric: { __name__: _, ...labels }, values }) => ({
            labels,
            // "NaN" is how a percentile says that nothing happened.
            points: values
              .map(([time, value]): Point => [time, Number(value)])
              .filter(([, value]) => Number.isFinite(value)),
          })),
      };
    },

    async logLabels(span, context) {
      const read = await open('loki', context);
      const period = nanoSpan(span);
      const labels = (await read('/loki/api/v1/labels', period, names.optional())) ?? [];
      return Promise.all(
        labels.slice(0, MAX_LABELS).map(async (label) => {
          const path = `/loki/api/v1/label/${encodeURIComponent(label)}/values`;
          const values = (await read(path, period, names.optional())) ?? [];
          return { label, values: values.slice(0, MAX_VALUES).map((v) => v.slice(0, 200)) };
        }),
      );
    },

    async logLines(query, { limit, ...span }, context) {
      const read = await open('loki', context);
      const text = logql(query);
      const { result } = await read(
        '/loki/api/v1/query_range',
        { query: text, ...nanoSpan(span), limit: String(limit), direction: 'backward' },
        streams,
      );
      return {
        query: text,
        lines: result.flatMap(({ values }) =>
          values.map(([time, line]) => ({ time: Number(time) / 1e9, line })),
        ),
      };
    },
  };
}
