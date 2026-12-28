/** Arithmetic over metrics and logs. Nothing here knows a vendor or a model. */

export type Point = [seconds: number, value: number];
export type SeriesState = 'up' | 'down' | 'new' | 'gone' | 'climbing' | 'normal';
export interface Change {
  state: SeriesState;
  /** When it began to differ, and when it stopped, in seconds. */
  at: number | null;
  until: number | null;
  before: number | null;
  during: number | null;
}

/** Fewer points in a row than this are noise. */
export const SUSTAINED = 3;
/** A climb has to go on through this many equal parts of the whole time, before and during. */
const PARTS = 8;

export function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

/**
 * Compares the time from `from` with the time before it. A series differs when it leaves the range
 * it kept to before, by a clear margin and for several points in a row. The range is measured with
 * medians, so a single old spike does not hide a new problem.
 */
export function compare(
  points: Point[],
  window: { from: number; to: number; step: number },
): Change {
  const { from, to, step } = window;
  const old = points.filter(([time]) => time < from);
  const recent = points.filter(([time]) => time >= from);
  const before = old.length ? median(old.map(([, value]) => value)) : null;
  const typical = recent.length ? median(recent.map(([, value]) => value)) : null;
  const normal: Change = { state: 'normal', at: null, until: null, before, during: typical };

  if (before === null || old.length < SUSTAINED) {
    if (recent.length < SUSTAINED) return normal;
    const last = recent.at(-1)!;
    return {
      state: 'new',
      at: recent[0]![0],
      until: to - last[0] > SUSTAINED * step ? last[0] : null,
      before: null,
      during: Math.max(...recent.map(([, value]) => value)),
    };
  }
  const deviations = old.map(([, value]) => Math.abs(value - before));
  // 1.48 turns a median deviation into a standard one. The second term keeps a perfectly steady
  // series from reacting to a rounding difference.
  const margin = Math.max(6 * 1.48 * median(deviations), 0.2 * Math.abs(before), 1e-9);
  const side = (value: number) =>
    value > before + margin ? 'up' : value < before - margin ? 'down' : 'normal';

  let run: Point[] = [];
  let runSide = 'normal';
  let found: { state: 'up' | 'down'; at: number; until: number | null; during: number } | undefined;
  for (const point of recent) {
    const now = side(point[1]);
    if (now !== runSide) {
      if (found && runSide === found.state) found.until ??= point[0];
      run = [];
      runSide = now;
    }
    run.push(point);
    if (now === 'normal' || run.length < SUSTAINED) continue;
    if (found && now !== found.state) continue;
    const values = run.map(([, value]) => value);
    const extreme = now === 'up' ? Math.max(...values) : Math.min(...values);
    found ??= { state: now, at: run[0]![0], until: null, during: extreme };
    found.until = null;
    found.during =
      found.state === 'up' ? Math.max(found.during, extreme) : Math.min(found.during, extreme);
  }
  if (found) return { ...found, before };

  const last = points.at(-1)!;
  if (to - last[0] > SUSTAINED * step) {
    return { state: 'gone', at: last[0] + step, until: null, before, during: null };
  }
  return climb(points) ?? normal;
}

/**
 * A slow climb, such as a memory leak, stretches the range that `compare` measures and so hides
 * itself. What gives it away is that every part of the time lies above the part before.
 */
function climb(points: Point[]): Change | null {
  if (points.length < PARTS * SUSTAINED) return null;
  const levels = Array.from({ length: PARTS }, (_, index) => {
    const part = points.slice(
      Math.floor((index * points.length) / PARTS),
      Math.floor(((index + 1) * points.length) / PARTS),
    );
    return median(part.map(([, value]) => value));
  });
  const [first, last] = [levels[0]!, levels.at(-1)!];
  const isRising = levels.every((level, index) => index === 0 || level > levels[index - 1]!);
  if (!isRising || last - first <= Math.max(0.2 * Math.abs(first), 1e-9)) return null;
  return { state: 'climbing', at: points[0]![0], until: null, before: first, during: last };
}

/** Times at which a start time jumped forward: the process was restarted. */
export function restarts(points: Point[], from: number): number[] {
  return points
    .filter(
      ([time, value], index) => time >= from && index > 0 && value > points[index - 1]![1] + 1,
    )
    .map(([time]) => time);
}

/** Every nth point, so that a chart stays small. The first and last are kept. */
export function thin(points: Point[], max: number): Point[] {
  if (points.length <= max) return points;
  const every = (points.length - 1) / (max - 1);
  return Array.from({ length: max }, (_, index) => points[Math.round(index * every)]!);
}

const SECRETS: [RegExp, string][] = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g, '[key]'],
  [/\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]*/g, '[token]'],
  [/\b(bearer|basic)\s+[\w.~+/=-]{8,}/gi, '$1 [secret]'],
  [/\b(AKIA|ASIA)[A-Z0-9]{16}\b/g, '[aws key]'],
  [/\b(sk|pk|rk|ghp|gho|ghs|ghu|glpat|xox[abprs])[-_][\w-]{10,}/g, '[token]'],
  [/(\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@]*:)[^\s@/]+@/gi, '$1[secret]@'],
  [
    /((?:password|passwd|pwd|secret|token|api[-_]?key|access[-_]?key|authorization|cookie|session[-_]?id)["']?\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s,;&}]+)/gi,
    '$1[secret]',
  ],
  [/\b[\w.%+-]+@[\w-]+(\.[\w-]+)+\b/g, '[email]'],
];

/**
 * Removes what looks like a credential or an email address. A safety net, not a guarantee: a secret
 * without a telling name or shape stays.
 */
export const withoutSecrets = (text: string) =>
  SECRETS.reduce((result, [pattern, replacement]) => result.replace(pattern, replacement), text);

const VARIABLE: [RegExp, string][] = [
  [/\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d(?:[.,]\d+)?(?:Z|[+-]\d\d:?\d\d)?/g, '<time>'],
  [/\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b/gi, '<id>'],
  [/\b(?=[0-9a-f]*\d)[0-9a-f]{8,}\b/gi, '<id>'],
  [/\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b/g, '<address>'],
  [/\d+(?:\.\d+)?/g, '<n>'],
];

/** The message inside a JSON line, or the line itself. */
function messageOf(line: string): string {
  if (!line.startsWith('{')) return line;
  try {
    const { level, severity, msg, message, error, err } = JSON.parse(line) as Record<
      string,
      unknown
    >;
    const words = [level ?? severity, msg ?? message, error ?? err]
      .filter((part) => part !== undefined && part !== null)
      .map((part) => (typeof part === 'string' ? part : JSON.stringify(part)));
    return words.length ? words.join(' ') : line;
  } catch {
    return line;
  }
}

/** Hostile lines can be huge, and the patterns above get slow on them. */
const MAX_LINE = 2_000;

export interface LogPattern {
  pattern: string;
  sample: string;
  before: number;
  during: number;
  /** First line of this kind in the incident, in seconds. */
  firstSeen: number | null;
  points: Point[];
}

/** Groups lines that differ only in numbers and ids, and counts them before and during. */
export function logPatterns(
  lines: { time: number; line: string }[],
  { from, step }: { from: number; step: number },
): LogPattern[] {
  const groups = new Map<string, LogPattern & { counts: Map<number, number> }>();
  for (const { time, line } of [...lines].sort((a, b) => a.time - b.time)) {
    const text = withoutSecrets(messageOf(line.trim()).slice(0, MAX_LINE));
    const pattern = VARIABLE.reduce((t, [find, put]) => t.replace(find, put), text).slice(0, 300);
    let group = groups.get(pattern);
    if (!group) {
      const sample = text.slice(0, 500);
      group = {
        pattern,
        sample,
        before: 0,
        during: 0,
        firstSeen: null,
        points: [],
        counts: new Map(),
      };
      groups.set(pattern, group);
    }
    if (time < from) group.before++;
    else {
      group.during++;
      group.firstSeen ??= time;
    }
    const slot = Math.floor(time / step) * step;
    group.counts.set(slot, (group.counts.get(slot) ?? 0) + 1);
  }
  return [...groups.values()].map(({ counts, ...group }) => ({ ...group, points: [...counts] }));
}
