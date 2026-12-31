'use client';
import { useState } from 'react';
import { axis, percent, type Axis } from '../lib/chart.ts';
import { dayLabel } from '../lib/format.ts';
import { Grow, Legend, Tip } from './charts/figure.tsx';
import { Table } from './ui.tsx';

interface Day {
  day: string;
  value: number;
  /** The part of `value` that went wrong. */
  bad?: number;
}

/**
 * One column for each day, or a line where the days run into each other. The same numbers stand in a
 * table below, for those who cannot see it.
 */
export function DayChart({
  title,
  days,
  format,
  tick = (value) => value.toLocaleString(),
  hasBad = false,
  line = false,
}: {
  title: string;
  days: Day[];
  format: (day: Day) => string;
  tick?: (value: number) => string;
  hasBad?: boolean;
  line?: boolean;
}) {
  const [pointed, setPointed] = useState<number>();
  const scale = axis(Math.max(...days.map(({ value }) => value)), { whole: !line });
  const current = pointed === undefined ? undefined : days[pointed];
  const centre = (index: number) => (index + 0.5) / days.length;
  return (
    <figure className="panel flex min-w-0 flex-col">
      <figcaption className="mb-8 flex flex-wrap items-baseline justify-between gap-x-6">
        <h2>{title}</h2>
        <span className="text-sm text-soft">Days in UTC</span>
      </figcaption>
      {scale ? (
        <>
          <div aria-hidden className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3">
            <div className="relative text-right text-sm text-soft">
              {scale.ticks.map((value) => (
                <span
                  key={value}
                  className="absolute right-0 translate-y-1/2 leading-none"
                  style={{ bottom: percent(value, scale.top) }}
                >
                  {tick(value)}
                </span>
              ))}
              {/* Holds the room that the labels need. */}
              <span className="invisible">{tick(scale.top)}</span>
            </div>
            <div className="relative h-52" onPointerLeave={() => setPointed(undefined)}>
              {scale.ticks.map((value) => (
                <span
                  key={value}
                  className={`absolute inset-x-0 h-px ${value ? 'bg-line/60' : 'bg-control'}`}
                  style={{ bottom: percent(value, scale.top) }}
                />
              ))}
              <Grow from="bottom" className="absolute inset-0">
                {line ? <Line days={days} scale={scale} /> : <Columns days={days} scale={scale} />}
              </Grow>
              <div className="absolute inset-0 flex">
                {days.map(({ day }, index) => (
                  <div
                    key={day}
                    className={`flex-1 ${!line && index === pointed ? 'bg-ink/6' : ''}`}
                    onPointerEnter={() => setPointed(index)}
                  />
                ))}
              </div>
              {current && (
                <>
                  {line && (
                    <div
                      className="pointer-events-none absolute inset-y-0 w-px bg-control"
                      style={{ left: `${centre(pointed!) * 100}%` }}
                    >
                      <span
                        className="absolute left-1/2 size-2.5 -translate-x-1/2 translate-y-1/2 rounded-full bg-mark ring-2 ring-panel"
                        style={{ bottom: percent(current.value, scale.top) }}
                      />
                    </div>
                  )}
                  <Tip at={centre(pointed!)} value={format(current)} name={dayLabel(current.day)} />
                </>
              )}
            </div>
            <span />
            <div className="mt-2 flex justify-between text-sm text-soft">
              <span>{dayLabel(days[0]!.day)}</span>
              <span>{dayLabel(days.at(-1)!.day)}</span>
            </div>
          </div>
          {hasBad && (
            <Legend
              items={[
                { name: 'All others', tone: 'main' },
                { name: 'Failed', tone: 'bad' },
              ]}
            />
          )}
          <details className="mt-4 text-sm">
            <summary className="cursor-pointer text-soft hover:text-ink">Show as a table</summary>
            <div className="mt-2 max-h-80 overflow-y-auto">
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
            </div>
          </details>
        </>
      ) : (
        <p className="text-soft">Nothing in this period.</p>
      )}
    </figure>
  );
}

const Columns = ({ days, scale: { top } }: { days: Day[]; scale: Axis }) => (
  <div className="flex h-full">
    {days.map(({ day, value, bad = 0 }) => (
      <div key={day} className="flex h-full flex-1 flex-col items-center justify-end gap-0.5 px-px">
        {bad > 0 && (
          <div
            className="min-h-1 w-full max-w-6 rounded-t bg-mark-bad"
            style={{ height: percent(bad, top) }}
          />
        )}
        {value > bad && (
          <div
            className={`min-h-0.5 w-full max-w-6 bg-mark ${bad ? '' : 'rounded-t'}`}
            style={{ height: percent(value - bad, top) }}
          />
        )}
      </div>
    ))}
  </div>
);

function Line({ days, scale: { top } }: { days: Day[]; scale: Axis }) {
  const points = days.map(
    ({ value }, index) => `${((index + 0.5) / days.length) * 100} ${100 - (value / top) * 100}`,
  );
  const edge = 50 / days.length;
  return (
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="size-full overflow-visible">
      <path d={`M${edge} 100L${points.join('L')}L${100 - edge} 100Z`} className="fill-mark/12" />
      <path
        d={`M${points.join('L')}`}
        fill="none"
        className="stroke-mark"
        strokeWidth="2"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}
