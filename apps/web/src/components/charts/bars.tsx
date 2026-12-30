'use client';
import { useState } from 'react';
import { axis, percent } from '../../lib/chart.ts';
import { FILL, Grow, Legend, Tip, type Tone } from './figure.tsx';

export interface Part {
  name: string;
  value: number;
  tone: Tone;
}

/** One bar for each row, from the same baseline. Several parts stand end to end. */
export function Bars({
  rows,
  format,
  legend = false,
}: {
  rows: { name: string; parts: Part[]; text: string }[];
  format: (value: number) => string;
  legend?: boolean;
}) {
  const [pointed, setPointed] = useState<string>();
  const totals = rows.map(({ parts }) => parts.reduce((sum, { value }) => sum + value, 0));
  const most = Math.max(0, ...totals);
  return (
    <div aria-hidden>
      <div className="space-y-3.5">
        {rows.map(({ name, parts, text }) => (
          <div key={name}>
            <p className="mb-1 flex justify-between gap-4 text-sm">
              <span className="min-w-0 truncate">{name}</span>
              <span className="whitespace-nowrap text-soft">{text}</span>
            </p>
            <div className="relative h-4 rounded-r bg-ground">
              <Grow from="left" className="flex h-full gap-0.5">
                {parts
                  .filter(({ value }) => value > 0)
                  .map((part, index, all) => (
                    <div
                      key={part.name}
                      className={`min-w-0.5 hover:brightness-110 ${FILL[part.tone]} ${index === all.length - 1 ? 'rounded-r' : ''}`}
                      style={{ width: percent(part.value, most) }}
                      onPointerEnter={() => setPointed(`${name} ${part.name}`)}
                      onPointerLeave={() => setPointed(undefined)}
                    />
                  ))}
              </Grow>
              {parts.map(
                (part) =>
                  pointed === `${name} ${part.name}` && (
                    <Tip
                      key={part.name}
                      at={part.value / most / 2}
                      value={format(part.value)}
                      name={part.name}
                    />
                  ),
              )}
            </div>
          </div>
        ))}
      </div>
      {legend && rows[0] && <Legend items={rows[0].parts} />}
    </div>
  );
}

/** Beside a number in a table, so rows can be compared without reading each one. */
export const CellBar = ({
  value,
  most,
  tone = 'main',
}: {
  value: number;
  most: number;
  tone?: Tone;
}) => (
  <span aria-hidden className="mr-3 inline-block h-2 w-20 align-middle">
    <span
      className={`block h-full rounded-r-sm ${FILL[tone]}`}
      style={{ width: percent(value, most) }}
    />
  </span>
);

/** Parts of one whole. The list below names each part and its number. */
export function Share({ parts }: { parts: Part[] }) {
  const all = parts.reduce((sum, { value }) => sum + value, 0);
  return (
    <>
      <div aria-hidden className="h-7 overflow-hidden rounded-md bg-ground">
        <Grow from="left" className="flex h-full gap-0.5">
          {parts
            .filter(({ value }) => value > 0)
            .map(({ name, value, tone }) => (
              <div
                key={name}
                className={`min-w-1 ${FILL[tone]}`}
                style={{ width: percent(value, all) }}
              />
            ))}
        </Grow>
      </div>
      <dl className="mt-4 space-y-1.5">
        {parts.map(({ name, value, tone }) => (
          <div key={name} className="flex items-center gap-2.5">
            <dt className="flex min-w-0 flex-1 items-center gap-2.5 text-soft">
              <span aria-hidden className={`size-2.5 shrink-0 rounded-[3px] ${FILL[tone]}`} />
              {name}
            </dt>
            <dd className="font-semibold">{value.toLocaleString()}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}

export interface Span {
  name: string;
  half: number;
  most95: number;
  most99?: number;
}

/** How far the slow end stands from the usual one: half of all within the first dot, 95% within the second. */
export function Ranges({ rows, format }: { rows: Span[]; format: (value: number) => string }) {
  const scale = axis(
    Math.max(0, ...rows.map(({ most95, most99 = 0 }) => Math.max(most95, most99))),
  );
  if (!scale) return null;
  const { top } = scale;
  const dot =
    'absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-panel';
  const has99 = rows.some(({ most99 }) => most99 !== undefined);
  return (
    <div aria-hidden>
      <div className="space-y-4">
        {rows.map(({ name, half, most95, most99 }) => (
          <div
            key={name}
            className="grid gap-x-5 sm:grid-cols-[11rem_minmax(0,1fr)] sm:items-center"
          >
            <span className="truncate text-sm">{name}</span>
            <div
              className="relative mr-2 h-6"
              title={`${name}: half within ${format(half)}, 95% within ${format(most95)}`}
            >
              <span className="absolute inset-x-0 top-1/2 h-px bg-line" />
              <span
                className="absolute top-1/2 h-1 -translate-y-1/2 bg-mark/45"
                style={{ left: percent(half, top), right: `calc(100% - ${percent(most95, top)})` }}
              />
              {most99 !== undefined && (
                <span
                  className="absolute top-1/2 h-3.5 w-0.5 -translate-y-1/2 bg-mark-quiet"
                  style={{ left: percent(most99, top) }}
                />
              )}
              <span className={`${dot} bg-mark-light`} style={{ left: percent(most95, top) }} />
              <span className={`${dot} bg-mark`} style={{ left: percent(half, top) }} />
            </div>
          </div>
        ))}
      </div>
      <div className="mt-1 grid gap-x-5 text-sm text-soft sm:grid-cols-[11rem_minmax(0,1fr)]">
        <span className="hidden sm:block" />
        <span className="mr-2 flex justify-between">
          <span>0</span>
          <span>{format(top)}</span>
        </span>
      </div>
      <Legend
        items={[
          { name: 'Half within', tone: 'main' },
          { name: '95% within', tone: 'light' },
          ...(has99 ? [{ name: '99% within', tone: 'quiet' as const }] : []),
        ]}
      />
    </div>
  );
}
