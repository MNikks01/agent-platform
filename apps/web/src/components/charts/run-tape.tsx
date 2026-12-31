'use client';
import { useState } from 'react';
import { percent } from '../../lib/chart.ts';
import { duration } from '../../lib/format.ts';
import { toTape } from '../../lib/run-tape.ts';
import type { Entry } from '../../lib/timeline.ts';
import { Panel, Tip } from './figure.tsx';

/** The list of what happened has the same times in words. */
export function RunTape({ entries }: { entries: Entry[] }) {
  const [pointed, setPointed] = useState<string>();
  const tape = toTape(entries);
  if (!tape) return null;
  const { totalMs, lanes } = tape;
  return (
    <Panel
      title="Where the time went"
      note="Each bar is one call. In the gaps the agent asked its model, or stood in the queue."
      className="mb-10"
    >
      <div aria-hidden>
        <div className="space-y-2">
          {lanes.map(({ name, isWait, spans }) => (
            <div
              key={name}
              className="grid gap-x-5 sm:grid-cols-[12rem_minmax(0,1fr)] sm:items-center"
            >
              <span className="truncate text-sm">{name}</span>
              <div className="relative h-6 rounded bg-ground">
                {spans.map(({ from, long, ms, isBad }, index) => (
                  <div
                    key={index}
                    className="absolute inset-y-0 flex min-w-1 items-center"
                    style={{
                      left: `min(${percent(from, 1)}, 100% - 4px)`,
                      width: percent(long, 1),
                    }}
                    onPointerEnter={() => setPointed(`${name} ${index}`)}
                    onPointerLeave={() => setPointed(undefined)}
                  >
                    <span
                      className={`h-3 w-full rounded-[3px] ${isWait ? 'tape-wait-across' : isBad ? 'bg-mark-bad' : 'bg-mark'}`}
                    />
                    {pointed === `${name} ${index}` && (
                      <Tip at={from + long / 2} value={duration(ms)} name={name} />
                    )}
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
        <p className="mt-1.5 flex justify-between text-sm text-soft sm:pl-[13.25rem]">
          <span>0</span>
          <span>{duration(totalMs)}</span>
        </p>
      </div>
    </Panel>
  );
}
