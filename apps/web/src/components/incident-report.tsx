'use client';
import type { IncidentEvidence, IncidentReport as Report } from '@platform/contracts';
import { useState } from 'react';
import { measured, postmortem, sortEvidence } from '../lib/evidence.ts';
import { when } from '../lib/format.ts';
import { Button, Json } from './ui.tsx';

const OUTCOME: Record<Report['outcome'], string> = {
  likely_cause: 'There is a well supported cause. A person still has to confirm it.',
  no_clear_cause: 'Something changed, but the evidence does not settle why.',
  nothing_unusual: 'Nothing unusual was found.',
};
const clock = new Intl.DateTimeFormat(undefined, { timeStyle: 'medium' });
const timeOf = (iso: string) => clock.format(new Date(iso));

interface Period {
  from: number;
  start: number;
  to: number;
}

/** Causes first, then everything measured, on one time axis so that the order of events shows. */
export function IncidentReport({ report }: { report: Report }) {
  const { window, causes, unknowns, followUps } = report;
  const { changed, normal } = sortEvidence(report.evidence);
  const numbers = new Map([...changed, ...normal].map(({ id }, index) => [id, index + 1]));
  const seconds = (iso: string) => Date.parse(iso) / 1000;
  const period = {
    from: seconds(window.baselineFrom),
    start: seconds(window.from),
    to: seconds(window.to),
  };
  const links = (ids: string[]) =>
    ids.map((id) => (
      <a
        key={id}
        href={`#evidence-${id}`}
        aria-label={`Evidence ${numbers.get(id)}`}
        className="mr-1 inline-block min-w-6 rounded-sm border border-line px-1 text-center text-sm hover:bg-panel"
      >
        {numbers.get(id)}
      </a>
    ));
  const items = (list: IncidentEvidence[]) =>
    list.map((item) => (
      <Evidence key={item.id} item={item} number={numbers.get(item.id)!} period={period} />
    ));

  return (
    <div className="space-y-10">
      <div className="max-w-prose space-y-3">
        <p className="text-lg font-semibold">{OUTCOME[report.outcome]}</p>
        <p className="whitespace-pre-line">{report.summary}</p>
        {report.impact && <p>Impact: {report.impact}</p>}
        <p className="text-sm text-soft">
          Examined {when(window.from)} to {when(window.to)}, compared with the same length of time
          before.
        </p>
        <Button onClick={() => download(report)}>Download postmortem draft</Button>
      </div>

      {causes.length > 0 && (
        <section>
          <h3 className="mb-4">Possible causes</h3>
          <ol className="max-w-prose space-y-8">
            {causes.map((cause, index) => (
              <li key={index} className="space-y-2">
                <p className="font-semibold">{cause.statement}</p>
                <p>
                  {cause.strength === 'strong'
                    ? 'Well supported.'
                    : `Weakly supported. ${cause.doubts.join(' ')}`}
                </p>
                <p>
                  {cause.supports.length > 0 && <>For it: {links(cause.supports)}</>}{' '}
                  {cause.contradicts.length > 0 && <>Against it: {links(cause.contradicts)}</>}
                </p>
                <p className="border-l-4 border-line pl-3">Recommended: {cause.recommendation}</p>
              </li>
            ))}
          </ol>
        </section>
      )}

      {changed.length > 0 && (
        <section>
          <h3>What changed, in order</h3>
          <p className="mt-1 mb-4 text-sm text-soft">
            Measured, not guessed. The shaded part is the time examined. The upright line marks when
            the change began.
          </p>
          <Axis period={period} />
          <ol className="divide-y divide-line border-y border-line">{items(changed)}</ol>
        </section>
      )}
      {normal.length > 0 && (
        <details>
          <summary className="cursor-pointer">Looked at and unchanged ({normal.length})</summary>
          <ol className="mt-3 divide-y divide-line border-y border-line">{items(normal)}</ol>
        </details>
      )}
      <Bullets title="Not known" items={unknowns} />
      <Bullets title="Follow-up work" items={followUps} />
    </div>
  );
}

function Bullets({ title, items }: { title: string; items: string[] }) {
  if (!items.length) return null;
  return (
    <section className="max-w-prose">
      <h3 className="mb-3">{title}</h3>
      <ul className="list-disc space-y-1 pl-5 break-words">
        {items.map((item, index) => (
          <li key={index}>{item}</li>
        ))}
      </ul>
    </section>
  );
}

const ROW = 'grid gap-x-6 gap-y-2 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]';

function Axis({ period: { from, start, to } }: { period: Period }) {
  const label = (time: number) => timeOf(new Date(time * 1000).toISOString());
  return (
    <div aria-hidden className={`${ROW} pb-1 text-sm text-soft`}>
      <span className="hidden md:block" />
      <div className="flex justify-between">
        <span>{label(from)}</span>
        <span className="hidden sm:block">{label(start)}</span>
        <span>{label(to)}</span>
      </div>
    </div>
  );
}

function Evidence({
  item,
  number,
  period,
}: {
  item: IncidentEvidence;
  number: number;
  period: Period;
}) {
  return (
    <li
      id={`evidence-${item.id}`}
      className={`${ROW} scroll-mt-6 py-4 target:outline-2 target:outline-offset-4 target:outline-control`}
    >
      <div className="min-w-0 space-y-1">
        <p className="break-words">
          <span className="mr-2 text-sm text-soft">{number}</span>
          <span className="font-semibold">{item.title}</span>
        </p>
        <p>
          {measured(item)}
          {item.at && (
            <span className="text-soft">
              {' '}
              {timeOf(item.at)}
              {item.until && ` to ${timeOf(item.until)}`}
            </span>
          )}
        </p>
        <details className="text-sm">
          <summary className="cursor-pointer text-soft">How it was found</summary>
          <div className="mt-2 space-y-2">
            <Json value={item.query} label={`Query of evidence ${number}`} />
            {item.sample && <Json value={item.sample} label={`Log line of evidence ${number}`} />}
          </div>
        </details>
      </div>
      <Chart item={item} period={period} />
    </li>
  );
}

const WIDTH = 600;
const HEIGHT = 56;

/** One series, no colour of its own. Its numbers are in the text beside it. */
function Chart({ item, period }: { item: IncidentEvidence; period: Period }) {
  const [near, setNear] = useState<[number, number]>();
  const { points, kind } = item;
  const { from, start, to } = period;
  const x = (time: number) => ((time - from) / (to - from)) * WIDTH;
  const values = points.map(([, value]) => value);
  const low = Math.min(0, ...values);
  const high = Math.max(...values, low + 1e-9);
  const y = (value: number) => HEIGHT - 4 - ((value - low) / (high - low)) * (HEIGHT - 8);
  const gap = 4 * ((to - from) / Math.max(60, points.length));
  const path = points
    .map(([time, value], index) => {
      if (kind === 'log') return `M${x(time)} ${y(0)}V${y(value)}`;
      const joins = index > 0 && time - points[index - 1]![0] <= gap;
      return `${joins ? 'L' : 'M'}${x(time)} ${y(value)}`;
    })
    .join('');
  const began = item.at && x(Date.parse(item.at) / 1000);
  return (
    <div className="min-w-0">
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        preserveAspectRatio="none"
        role="img"
        aria-label={`${item.title}. ${measured(item)}`}
        className="block h-14 w-full"
        onPointerLeave={() => setNear(undefined)}
        onPointerMove={({ currentTarget, clientX }) => {
          const box = currentTarget.getBoundingClientRect();
          const time = from + ((clientX - box.left) / box.width) * (to - from);
          const closest = points.reduce<[number, number] | undefined>(
            (best, point) =>
              best && Math.abs(best[0] - time) <= Math.abs(point[0] - time) ? best : point,
            undefined,
          );
          setNear(closest);
        }}
      >
        <rect x={x(start)} width={WIDTH - x(start)} height={HEIGHT} className="fill-panel" />
        {typeof began === 'number' && (
          <path
            d={`M${began} 0V${HEIGHT}`}
            className="stroke-soft"
            strokeWidth={kind === 'change' || kind === 'alert' ? 4 : 1}
            vectorEffect="non-scaling-stroke"
          />
        )}
        <path
          d={path}
          className="fill-none stroke-ink"
          strokeWidth={2}
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      {points.length > 0 && (
        <p aria-hidden className="h-5 text-right text-sm text-soft">
          {near &&
            `${timeOf(new Date(near[0] * 1000).toISOString())}: ${Number(near[1].toPrecision(3)).toLocaleString()}`}
        </p>
      )}
    </div>
  );
}

function download(report: Report) {
  const url = URL.createObjectURL(new Blob([postmortem(report)], { type: 'text/markdown' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'postmortem.md';
  link.click();
  URL.revokeObjectURL(url);
}
