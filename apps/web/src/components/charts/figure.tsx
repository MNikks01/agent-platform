'use client';
import * as m from 'motion/react-m';
import type { ReactNode } from 'react';

export type Tone = 'main' | 'light' | 'bad' | 'quiet' | 'wait';
export const FILL: Record<Tone, string> = {
  main: 'bg-mark',
  light: 'bg-mark-light',
  bad: 'bg-mark-bad',
  quiet: 'bg-mark-quiet',
  wait: 'bg-mark-wait',
};

/** A drawing never carries a number alone: a table or a list on the same screen has them all. */
export const Panel = ({
  title,
  note,
  className = '',
  children,
}: {
  title: string;
  note?: ReactNode;
  className?: string;
  children: ReactNode;
}) => (
  <figure className={`panel min-w-0 ${className}`}>
    <figcaption className="mb-5">
      <h2>{title}</h2>
      {note && <p className="mt-1 text-sm text-soft">{note}</p>}
    </figcaption>
    {children}
  </figure>
);

export const Legend = ({ items }: { items: { name: string; tone: Tone }[] }) => (
  <p aria-hidden className="mt-4 flex flex-wrap gap-x-5 gap-y-1 text-sm text-soft">
    {items.map(({ name, tone }) => (
      <span key={name} className="inline-flex items-center gap-2">
        <span className={`size-2.5 rounded-[3px] ${FILL[tone]}`} />
        {name}
      </span>
    ))}
  </p>
);

/** Follows the pointer over a chart. It stays inside the plot at both ends. */
export function Tip({ at, value, name }: { at: number; value: string; name: string }) {
  return (
    <div
      className="pointer-events-none absolute -top-2 z-10 rounded-md border border-line bg-raised px-3 py-1.5 whitespace-nowrap shadow-lg"
      style={{ left: `${at * 100}%`, transform: `translate(${-at * 100}%, -100%)` }}
    >
      <span className="block font-semibold">{value}</span>
      <span className="block text-sm text-soft">{name}</span>
    </div>
  );
}

/** Marks grow from their baseline once, when the numbers arrive. */
export const Grow = ({
  from,
  className,
  children,
}: {
  from: 'bottom' | 'left';
  className?: string;
  children: ReactNode;
}) => (
  <m.div
    className={className ?? ''}
    style={{ originX: 0, originY: 1 }}
    initial={from === 'bottom' ? { scaleY: 0 } : { scaleX: 0 }}
    animate={from === 'bottom' ? { scaleY: 1 } : { scaleX: 1 }}
    transition={{ duration: 0.7, ease: [0.2, 0.8, 0.2, 1] }}
  >
    {children}
  </m.div>
);
