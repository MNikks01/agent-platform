import { z } from 'zod';
import { notConfigured } from './not-configured.ts';
import type { Point } from './signals.ts';

/** How agents ask a workspace's own monitoring. Code builds every query; no model writes one. */

const name = z.string().regex(/^[a-zA-Z_:][a-zA-Z0-9_:]{0,199}$/, 'Not a metric name');
const label = z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_]{0,99}$/, 'Not a label name');
const matcher = z.object({
  label,
  op: z.enum(['=', '!=', '=~', '!~']),
  value: z.string().max(300),
});
export const span = z.object({ from: z.number(), to: z.number(), step: z.number().int().min(1) });

export const metricQuery = z.object({
  metric: name,
  /** `rate` is for counters. The percentiles are for histograms. */
  measure: z.enum(['value', 'rate', 'p50', 'p95', 'p99']),
  combine: z.enum(['sum', 'avg', 'max', 'min']),
  where: z.array(matcher).max(10),
  by: z.array(label).max(4),
});
export type MetricQuery = z.output<typeof metricQuery>;
export const logQuery = z.object({
  /** At least one must name what is wanted, not only what is not. */
  where: z
    .array(matcher)
    .min(1)
    .max(10)
    .refine(
      (all) => all.some(({ op, value }) => (op === '=' || op === '=~') && value !== ''),
      'Name at least one label value to look for',
    ),
  contains: z.string().max(200),
  /** A regular expression, for our own code. The model has no such field. */
  matching: z.string().max(500).optional(),
});
export type LogQuery = z.output<typeof logQuery>;
export type Span = z.output<typeof span>;

export interface MonitoringContext {
  workspaceId: string;
  userId: string;
  signal: AbortSignal;
}
/** Implemented by an adapter for the workspace's own systems. Failures are ToolErrors. */
export interface Monitoring {
  connected: (context: MonitoringContext) => Promise<{ metrics: boolean; logs: boolean }>;
  metricNames: (span: Span, context: MonitoringContext) => Promise<string[]>;
  /** `query` is the text that was sent. */
  series: (
    query: MetricQuery,
    span: Span,
    context: MonitoringContext,
  ) => Promise<{ query: string; series: { labels: Record<string, string>; points: Point[] }[] }>;
  logLabels: (
    span: Span,
    context: MonitoringContext,
  ) => Promise<{ label: string; values: string[] }[]>;
  /** The newest `limit` lines. */
  logLines: (
    query: LogQuery,
    span: Span & { limit: number },
    context: MonitoringContext,
  ) => Promise<{ query: string; lines: { time: number; line: string }[] }>;
}

const missing = notConfigured('No monitoring adapter is set up here');
export const noMonitoring: Monitoring = {
  connected: missing,
  metricNames: missing,
  series: missing,
  logLabels: missing,
  logLines: missing,
};
