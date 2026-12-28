'use client';
import { useState } from 'react';
import { dayLabel } from '../lib/format.ts';
import { Table } from './ui.tsx';

interface Day {
  day: string;
  value: number;
  /** The part of `value` that went wrong. */
  bad?: number;
}

/** One column for each day. The same numbers stand in a table below, for those who cannot see it. */
export function DayChart({
  title,
  days,
  format,
  hasBad = false,
}: {
  title: string;
  days: Day[];
  format: (day: Day) => string;
  hasBad?: boolean;
}) {
  const [pointed, setPointed] = useState<number>();
  const most = Math.max(...days.map(({ value }) => value));
  const share = (part: number) => `${(part / most) * 100}%`;
  const current = pointed === undefined ? undefined : days[pointed];
  return (
    <figure className="min-w-0">
      <figcaption className="mb-3 flex flex-wrap items-baseline justify-between gap-x-6">
        <h2>{title}</h2>
        <span className="text-sm text-soft">
          {current ? `${dayLabel(current.day)}: ${format(current)}` : 'Days in UTC'}
        </span>
      </figcaption>
      {most > 0 ? (
        <>
          <div
            aria-hidden
            className="flex h-36 gap-0.5 border-b border-control"
            onPointerLeave={() => setPointed(undefined)}
          >
            {days.map(({ day, value, bad = 0 }, index) => (
              <div
                key={day}
                className={`flex flex-1 flex-col justify-end gap-0.5 ${index === pointed ? 'bg-panel' : ''}`}
                onPointerEnter={() => setPointed(index)}
              >
                {bad > 0 && (
                  <div
                    className="max-h-full min-h-1 rounded-t-sm bg-bad"
                    style={{ height: share(bad) }}
                  />
                )}
                {value > bad && (
                  <div
                    className={`min-h-0.5 bg-control ${bad ? '' : 'rounded-t-sm'}`}
                    style={{ height: share(value - bad) }}
                  />
                )}
              </div>
            ))}
          </div>
          <div aria-hidden className="mt-1 flex justify-between text-sm text-soft">
            <span>{dayLabel(days[0]!.day)}</span>
            <span>{dayLabel(days.at(-1)!.day)}</span>
          </div>
          {hasBad && (
            <p aria-hidden className="mt-2 flex gap-5 text-sm">
              <span>
                <span className="mr-1.5 inline-block size-2.5 rounded-sm bg-bad" />
                Failed
              </span>
              <span>
                <span className="mr-1.5 inline-block size-2.5 rounded-sm bg-control" />
                All others
              </span>
            </p>
          )}
          <details className="mt-3 text-sm">
            <summary className="cursor-pointer text-soft">Show as a table</summary>
            <Table label={title} headings={['Day', title]} narrow>
              {days
                .filter(({ value }) => value > 0)
                .map((day) => (
                  <tr key={day.day} className="border-b border-line">
                    <td className="py-1.5 pr-4 whitespace-nowrap">{dayLabel(day.day)}</td>
                    <td className="py-1.5">{format(day)}</td>
                  </tr>
                ))}
            </Table>
          </details>
        </>
      ) : (
        <p className="text-soft">Nothing in this period.</p>
      )}
    </figure>
  );
}
