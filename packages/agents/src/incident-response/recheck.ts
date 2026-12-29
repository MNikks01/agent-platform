import { defineTool, ToolError } from '@platform/agent-runtime';
import { incidentReport, type IncidentEvidence, type IncidentReport } from '@platform/contracts';
import { z } from 'zod';
import {
  logQuery,
  metricQuery,
  span,
  type Monitoring,
  type MonitoringContext,
  type Span,
} from '../shared/monitoring.ts';
import { compare, logPatterns, median, type Point } from '../shared/signals.ts';

/**
 * Measures again what an earlier investigation found, to see whether it is over. Compares with the
 * time before the incident. No model takes part, and a fix that reports success counts for nothing.
 */

/** Finished runs of this agent in the same workspace. */
export interface Reports {
  /** The report of one run, or a ToolError. */
  read: (executionId: string, context: MonitoringContext) => Promise<unknown>;
  /** The latest ones first, without their measurements. */
  recent: (max: number, context: MonitoringContext) => Promise<PastIncident[]>;
}
const pastIncident = z.object({
  executionId: z.uuid(),
  description: z.string(),
  /** The time that was examined. */
  from: z.iso.datetime(),
  to: z.iso.datetime(),
  /** Titles of what changed, apart from releases and restarts. */
  signals: z.array(z.string()),
  /** The best supported cause, if there was one. */
  cause: z.string().nullable(),
});
export type PastIncident = z.output<typeof pastIncident>;

/** How many changes of a report are measured again. */
export const SIGNALS = 20;
const LINES = 1_000;
/** How many earlier investigations are compared, and how many are shown. */
const PAST = 50;
const SHOWN = 3;
const STALE_STEPS = 3;

const common = {
  version: '1',
  permission: 'execution:run',
  risk: 'low',
  effect: 'reads',
  repeatable: true,
  maxPerMinute: 120,
  timeoutMs: 60_000,
  maxOutputBytes: 400_000,
} as const;
const again = z.object({
  query: z.record(z.string(), z.unknown()),
  labels: z.record(z.string(), z.string()),
  title: z.string(),
  baseline: span,
  fresh: span,
});
const measurement = z.object({
  /** Before the incident and now. For log lines, one point with their number now. */
  points: z.array(z.tuple([z.number(), z.number()])),
});

/** The stored parts of a query are checked again, as if they came from anywhere. */
function parse<T extends z.ZodType>(schema: T, query: unknown): z.output<T> {
  const parsed = schema.safeParse(query);
  if (parsed.success) return parsed.data;
  throw new ToolError('NOT_REPEATABLE', 'The query of that report cannot be repeated');
}

export const recheckTools = (monitoring: Monitoring, reports: Reports) => ({
  earlier: defineTool({
    ...common,
    name: 'reports.read',
    description: 'Reads the report of an earlier run of this agent in this workspace.',
    permission: 'execution:read',
    maxOutputBytes: 2_000_000,
    input: z.object({ executionId: z.uuid() }),
    output: z.object({ report: incidentReport }),
    target: ({ executionId }) => executionId,
    async execute({ executionId }, context) {
      const parsed = incidentReport.safeParse(await reports.read(executionId, context));
      if (parsed.success) return { report: parsed.data };
      throw new ToolError('NOT_REPEATABLE', 'That run has no report that can be checked again');
    },
  }),
  past: defineTool({
    ...common,
    name: 'reports.recent',
    description:
      'Lists what changed in the latest incidents this agent examined in this workspace.',
    permission: 'execution:read',
    maxOutputBytes: 1_000_000,
    input: z.object({}),
    output: z.object({ incidents: z.array(pastIncident) }),
    target: () => 'earlier incidents',
    execute: async (_, context) => ({ incidents: await reports.recent(PAST, context) }),
  }),
  measureAgain: defineTool({
    ...common,
    name: 'monitoring.measure_again',
    description: 'Reads a metric as it is now and as it was before an earlier incident.',
    input: again,
    output: measurement,
    target: ({ title }) => title,
    async execute({ query, labels, baseline, fresh }, context) {
      const wanted = parse(metricQuery, query);
      const read = async (window: Span) => {
        const { series } = await monitoring.series(wanted, window, context);
        const same = series.find((item) => sameLabels(item.labels, labels));
        return same?.points.filter(([time]) => time >= window.from && time <= window.to) ?? [];
      };
      const [before, now] = await Promise.all([read(baseline), read(fresh)]);
      return { points: [...before, ...now] };
    },
  }),
  countAgain: defineTool({
    ...common,
    name: 'monitoring.count_again',
    description: 'Counts log lines of one kind as they appear now.',
    input: again,
    output: measurement,
    target: ({ title }) => title,
    async execute({ query, title, fresh }, context) {
      const wanted = parse(logQuery, query);
      const { lines } = await monitoring.logLines(wanted, { ...fresh, limit: LINES }, context);
      const same = logPatterns(lines, fresh).find(({ pattern }) => pattern.slice(0, 200) === title);
      return { points: [[fresh.to, same?.during ?? 0] as Point] };
    },
  }),
});

const sameLabels = (a: Record<string, string>, b: Record<string, string>) =>
  Object.keys(a).length === Object.keys(b).length &&
  Object.entries(a).every(([key, value]) => b[key] === value);

type Signal = NonNullable<IncidentReport['check']>['signals'][number];
type Judgement = Pick<Signal, 'verdict' | 'text'>;
const show = (value: number) => Number(value.toPrecision(3)).toLocaleString('en-US');

/**
 * Earlier incidents in which mostly the same things changed. That is all it says: the same signs can
 * have another cause. One shared sign is too common to mention.
 */
export function similarIncidents(
  evidence: Pick<IncidentEvidence, 'kind' | 'state' | 'title'>[],
  window: { from: number },
  past: PastIncident[],
): NonNullable<IncidentReport['earlier']> {
  const now = new Set(
    evidence
      .filter(({ kind, state }) => kind !== 'change' && state !== 'normal')
      .map(({ title }) => title),
  );
  return past
    .filter(({ to }) => Date.parse(to) / 1000 <= window.from)
    .map(({ signals, to: _, from, ...incident }) => {
      const before = new Set(signals);
      const shared = [...before].filter((title) => now.has(title));
      return {
        ...incident,
        at: from,
        shared,
        share: shared.length / Math.min(before.size, now.size),
      };
    })
    .filter(({ shared, share }) => shared.length > 1 && share >= 0.5)
    .sort((a, b) => b.shared.length - a.shared.length || b.at.localeCompare(a.at))
    .slice(0, SHOWN)
    .map(({ share: _, ...incident }) => incident);
}

/** Decides for one change whether it is over. Missing measurements never count as good news. */
export function judge(
  { kind, state, before, during }: Pick<IncidentEvidence, 'kind' | 'state' | 'before' | 'during'>,
  { points }: { points: Point[] },
  fresh: Span,
  incidentSeconds: number,
): Judgement {
  const length = fresh.to - fresh.from;
  const minutes = Math.round(length / 60);
  if (kind === 'log') {
    const count = points[0]?.[1] ?? 0;
    const text = `${show(count)} such lines in the last ${minutes} minutes.`;
    if (state === 'gone') return { verdict: count > 0 ? 'back' : 'unknown', text };
    const usual = ((before ?? 0) * length) / incidentSeconds;
    return { verdict: count >= 3 && count > 3 * usual ? 'still' : 'back', text };
  }
  const recent = points.filter(([time]) => time >= fresh.from);
  const isFresh = recent.length > 0 && fresh.to - recent.at(-1)![0] <= STALE_STEPS * fresh.step;
  if (kind === 'alert') {
    return isFresh
      ? { verdict: 'still', text: 'It is still firing.' }
      : { verdict: 'back', text: 'It is not firing.' };
  }
  if (!isFresh || recent.length < 3) {
    return state === 'gone'
      ? { verdict: 'still', text: 'It is still not reported.' }
      : { verdict: 'unknown', text: 'There are no fresh measurements.' };
  }
  const now = show(median(recent.map(([, value]) => value)));
  if (state === 'gone') return { verdict: 'back', text: `It is reported again, around ${now}.` };
  if (state === 'new') {
    return recent.every(([, value]) => value === 0)
      ? { verdict: 'back', text: 'It is at zero.' }
      : { verdict: 'still', text: `It is still there, around ${now}.` };
  }
  if (state === 'climbing' && before !== null && during !== null) {
    const values = recent.map(([, value]) => value);
    const isLow = median(values) < (before + during) / 2;
    if (!isLow) return { verdict: 'still', text: `Around ${now} now. It has not come down.` };
    return compare(recent, { ...fresh, from: fresh.from + length / 2 }).state === 'normal'
      ? { verdict: 'back', text: `Around ${now} now, and no longer climbing.` }
      : { verdict: 'still', text: `Around ${now} now. It came down, but is climbing again.` };
  }
  if (points.length - recent.length < 3) {
    return { verdict: 'unknown', text: `Now around ${now}. The time before is no longer stored.` };
  }
  const usual = before === null ? '' : `, and ${show(before)} before the incident`;
  return compare(points, fresh).state === 'normal'
    ? { verdict: 'back', text: `Around ${now} now${usual}.` }
    : { verdict: 'still', text: `Around ${now} now${usual}. That is not back to normal.` };
}

/** "Recovered" needs every change to be over, and at least one that was measured, not only silence. */
export function summarise(
  signals: Signal[],
  evidence: Pick<IncidentEvidence, 'kind'>[],
  minutes: number,
): Pick<IncidentReport, 'outcome' | 'summary'> {
  const count = (wanted: Signal['verdict']) =>
    signals.filter(({ verdict }) => verdict === wanted).length;
  const [still, unknown] = [count('still'), count('unknown')];
  const all = signals.length;
  if (still) {
    return {
      outcome: 'not_recovered',
      summary: `${still} of ${all} changes from the earlier report are still there, looking at the last ${minutes} minutes.`,
    };
  }
  const measured = signals.some(
    ({ verdict }, index) => verdict === 'back' && evidence[index]!.kind === 'metric',
  );
  if (unknown || !measured) {
    return {
      outcome: 'unclear',
      summary: unknown
        ? `${unknown} of ${all} changes from the earlier report could not be measured. The others are over.`
        : 'Alerts and log lines are quiet, but no metric was there to confirm it.',
    };
  }
  return {
    outcome: 'recovered',
    summary: `All ${all} changes from the earlier report are over, looking at the last ${minutes} minutes. That does not show that the cause is gone, or that it will not come back.`,
  };
}
