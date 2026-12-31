'use client';
import { monthPassed, percent } from '../lib/chart.ts';
import { dollars } from '../lib/format.ts';
import { useWorkspace } from '../lib/queries.ts';

/** How much of this month's budget is used. Runs stop when it is used up. */
export function Budget({ spent }: { spent: number }) {
  const { data } = useWorkspace();
  if (!data) return null;
  const { monthlyBudgetUsd: budget } = data;
  const share = budget > 0 ? Math.min(100, (spent / budget) * 100) : 100;
  const passed = Math.round(monthPassed(new Date()) * 100);
  return (
    <section aria-labelledby="budget" className="panel">
      <h2 id="budget">Model budget this month</h2>
      <p className="mt-3 text-2xl font-semibold">
        {dollars(spent)} of {dollars(budget)}
      </p>
      <div className="relative mt-4">
        <div
          role="meter"
          aria-labelledby="budget"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(share)}
          className="h-2 overflow-hidden rounded-full bg-line"
        >
          <div
            className={`h-full rounded-full ${share >= 100 ? 'bg-mark-bad' : share >= 80 ? 'bg-mark-wait' : 'bg-mark'}`}
            style={{ width: percent(share, 100) }}
          />
        </div>
        <span
          aria-hidden
          className="absolute -inset-y-1.5 w-0.5 -translate-x-1/2 bg-ink"
          style={{ left: percent(passed, 100) }}
        />
      </div>
      <p className="mt-4 text-sm text-soft">
        The upright mark shows how much of the month has passed: {passed}%.{' '}
        {share >= 100
          ? 'The budget is used up, so runs that need a model stop.'
          : share >= 80
            ? 'Most of the budget is used. Owners were told by mail. Runs that need a model stop at the limit.'
            : 'Spending is an estimate from list prices, not a bill. Models without a known price are refused.'}
      </p>
    </section>
  );
}
