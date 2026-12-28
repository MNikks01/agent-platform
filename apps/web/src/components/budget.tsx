'use client';
import { dollars } from '../lib/format.ts';
import { useWorkspace } from '../lib/queries.ts';

/** How much of this month's budget is used. Runs stop when it is used up. */
export function Budget({ spent }: { spent: number }) {
  const { data } = useWorkspace();
  if (!data) return null;
  const { monthlyBudgetUsd: budget } = data;
  const share = budget > 0 ? Math.min(100, (spent / budget) * 100) : 100;
  return (
    <section aria-labelledby="budget">
      <h2 id="budget">Model budget this month</h2>
      <p className="mt-3 text-lg font-semibold">
        {dollars(spent)} of {dollars(budget)}
      </p>
      <div
        role="meter"
        aria-labelledby="budget"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(share)}
        className="mt-2 h-2 overflow-hidden rounded-sm bg-line"
      >
        <div
          className={`h-full ${share >= 100 ? 'bg-bad' : share >= 80 ? 'bg-wait' : 'bg-ink'}`}
          style={{ width: `${share}%` }}
        />
      </div>
      <p className="mt-2 text-sm text-soft">
        {share >= 100
          ? 'It is used up, so runs that need a model stop.'
          : share >= 80
            ? 'Most of it is used. Owners were told by mail. Runs that need a model stop at the limit.'
            : 'An estimate from list prices, not a bill. Models without a known price are left out.'}
      </p>
    </section>
  );
}
