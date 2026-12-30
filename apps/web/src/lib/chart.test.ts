import { describe, expect, it } from 'vitest';
import { axis, monthPassed, percent } from './chart.ts';

describe('axis', () => {
  it('covers the largest value with a few round numbers', () => {
    expect(axis(3, { whole: true })).toEqual({ top: 3, ticks: [0, 1, 2, 3] });
    expect(axis(1, { whole: true })).toEqual({ top: 1, ticks: [0, 1] });
    expect(axis(87)).toEqual({ top: 100, ticks: [0, 25, 50, 75, 100] });
    expect(axis(0.0042)?.ticks).toEqual([0, 0.002, 0.004, 0.006]);
  });
  it('never counts half a run', () => {
    for (const most of [1, 2, 5, 6, 9, 10, 11, 37, 999]) {
      const { top, ticks } = axis(most, { whole: true })!;
      expect(top).toBeGreaterThanOrEqual(most);
      expect(ticks.length).toBeLessThanOrEqual(5);
      expect(ticks.every(Number.isInteger)).toBe(true);
    }
  });
  it('has nothing to draw without a value', () => {
    expect(axis(0)).toBeNull();
    expect(axis(NaN)).toBeNull();
    expect(axis(-Infinity)).toBeNull();
  });
});

describe('percent', () => {
  it('stays inside the plot', () => {
    expect(percent(5, 10)).toBe('50%');
    expect(percent(20, 10)).toBe('100%');
    expect(percent(-1, 10)).toBe('0%');
    expect(percent(1, 0)).toBe('0%');
  });
});

describe('monthPassed', () => {
  it('counts in UTC, also at the ends of a year', () => {
    expect(monthPassed(new Date('2026-01-01T00:00:00Z'))).toBe(0);
    expect(monthPassed(new Date('2026-02-15T00:00:00Z'))).toBe(0.5);
    expect(monthPassed(new Date('2026-12-31T23:59:59Z'))).toBeCloseTo(1, 5);
  });
});
