export interface Axis {
  /** The value at the top edge of the plot. */
  top: number;
  /** From zero to `top`, evenly spaced. */
  ticks: number[];
}

const STEPS = [1, 2, 2.5, 5, 10];

/** An axis from zero with round numbers and at most five of them, or null when there is nothing to draw. */
export function axis(most: number, { whole = false } = {}): Axis | null {
  if (!(most > 0) || !Number.isFinite(most)) return null;
  const rough = most / 4;
  const scale = 10 ** Math.floor(Math.log10(rough));
  let step = scale * STEPS.find((factor) => factor * scale >= rough * (1 - 1e-9))!;
  if (whole) step = Math.max(1, Math.ceil(step));
  const count = Math.ceil(most / step - 1e-9);
  const ticks = Array.from({ length: count + 1 }, (_, index) => clean(index * step));
  return { top: ticks.at(-1)!, ticks };
}
/** 0.1 + 0.2 must not become 0.30000000000000004 on an axis. */
const clean = (value: number) => Number(value.toPrecision(12));

/** Where a value stands between zero and `top`, as a CSS percentage. */
export const percent = (value: number, top: number) =>
  `${top > 0 ? Math.min(100, Math.max(0, (value / top) * 100)) : 0}%`;

/** How much of the month has passed, in UTC like the budget itself. */
export function monthPassed(now: Date): number {
  const start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth());
  const end = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1);
  return (now.getTime() - start) / (end - start);
}
