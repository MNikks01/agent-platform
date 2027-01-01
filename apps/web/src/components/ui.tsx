'use client';
import type { ExecutionStatus } from '@platform/contracts';
import * as m from 'motion/react-m';
import Link from 'next/link';
import { useEffect, useId, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { messageOf } from '../lib/api.ts';
import { STATUS_LABEL } from '../lib/format.ts';

const BUTTON = {
  primary: 'bg-accent text-accent-ink hover:bg-accent-strong',
  plain: 'border border-control hover:border-accent hover:bg-raised',
  danger: 'border border-bad text-bad hover:bg-raised',
};
const buttonClass = (kind: keyof typeof BUTTON) =>
  `inline-flex min-h-10 items-center justify-center rounded-md px-4 font-semibold disabled:opacity-50 ${BUTTON[kind]}`;

export function Button({
  kind = 'plain',
  className = '',
  ...props
}: ComponentProps<'button'> & { kind?: keyof typeof BUTTON }) {
  return <button type="button" {...props} className={`${buttonClass(kind)} ${className}`} />;
}

export function LinkButton({
  kind = 'plain',
  ...props
}: ComponentProps<typeof Link> & { kind?: keyof typeof BUTTON }) {
  return <Link {...props} className={buttonClass(kind)} />;
}

export const controlClass =
  'block w-full min-h-10 rounded-md border border-control bg-ground px-3 py-2 text-ink hover:border-accent';

/** A label tied to its control, with room for a hint. */
export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string | undefined;
  children: (ids: { id: string; 'aria-describedby'?: string }) => ReactNode;
}) {
  const id = useId();
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block font-semibold">
        {label}
      </label>
      {children({ id, ...(hint && { 'aria-describedby': `${id}-hint` }) })}
      {hint && (
        <p id={`${id}-hint`} className="text-sm text-soft">
          {hint}
        </p>
      )}
    </div>
  );
}

export function Failure({ error }: { error: unknown }) {
  if (!error) return null;
  return (
    <Notice kind="bad" role="alert">
      <p className="whitespace-pre-line text-bad">{messageOf(error)}</p>
    </Notice>
  );
}

const Bone = ({ className }: { className: string }) => (
  <span className={`block animate-pulse rounded-md bg-line/60 ${className}`} />
);

const BONES = {
  list: (
    <div className="border-t border-line">
      {['w-1/3', 'w-1/2', 'w-2/5', 'w-1/4', 'w-1/3'].map((width, row) => (
        <div key={row} className="flex items-center gap-5 border-b border-line py-5">
          <Bone className="size-9 shrink-0" />
          <div className="grow space-y-2.5">
            <Bone className={`h-4 ${width}`} />
            <Bone className="h-3 w-3/4" />
          </div>
        </div>
      ))}
    </div>
  ),
  charts: (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1.9fr)_minmax(0,1fr)]">
      <Bone className="h-44 rounded-xl xl:col-span-2" />
      <Bone className="h-64 rounded-xl" />
      <Bone className="h-64 rounded-xl" />
    </div>
  ),
  page: (
    <div className="space-y-4">
      <Bone className="h-8 w-56 max-w-full" />
      <Bone className="h-4 w-96 max-w-full" />
      <Bone className="mt-8 h-40 rounded-xl" />
      <Bone className="h-4 w-4/5" />
      <Bone className="h-4 w-2/3" />
    </div>
  ),
};

const SLOW_MS = 5_000;

/** The outline of what will appear. If that takes long, it says why. */
export function Loading({ shape = 'list' }: { shape?: keyof typeof BONES }) {
  const [isSlow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), SLOW_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <div>
      <p role="status" className={isSlow ? 'mb-6 text-soft' : 'sr-only'}>
        {isSlow
          ? 'Still loading. After a quiet time the server has to start first, which can take a minute.'
          : 'Loading'}
      </p>
      <div aria-hidden>{BONES[shape]}</div>
    </div>
  );
}

const STATUS_STYLE: Partial<Record<ExecutionStatus, string>> = {
  WAITING_FOR_APPROVAL: 'text-wait font-semibold',
  COMPLETED: 'text-good',
  FAILED: 'text-bad',
  TIMED_OUT: 'text-bad',
  CANCELLED: 'text-soft',
};
const STATUS_MARK: Record<ExecutionStatus, string> = {
  QUEUED: '○',
  RUNNING: '●',
  WAITING_FOR_APPROVAL: '‖',
  WAITING_FOR_AGENT: '◌',
  COMPLETED: '✓',
  FAILED: '✕',
  CANCELLED: '–',
  TIMED_OUT: '✕',
};

/** Shape and words carry the meaning; colour only repeats it. */
export const Status = ({ status }: { status: ExecutionStatus }) => (
  <span className={`whitespace-nowrap ${STATUS_STYLE[status] ?? ''}`}>
    <span aria-hidden className="mr-1.5 inline-block w-4 text-center">
      {STATUS_MARK[status]}
    </span>
    {STATUS_LABEL[status]}
  </span>
);

export const Json = ({ value, label }: { value: unknown; label: string }) => (
  <pre
    tabIndex={0}
    aria-label={label}
    role="region"
    className="max-h-96 overflow-auto rounded-md border border-line bg-ground p-3 font-mono text-sm break-words whitespace-pre-wrap"
  >
    {typeof value === 'string' ? value : JSON.stringify(value, null, 2)}
  </pre>
);

/** The top of a screen: what it is, what it is for, and the one thing to do from here. */
export const PageHead = ({
  title,
  children,
  action,
}: {
  title: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
}) => (
  <div className="mb-8 flex flex-wrap items-start justify-between gap-x-10 gap-y-4">
    <div className="min-w-0 max-w-3xl">
      <h1 className="break-words">{title}</h1>
      {children && <div className="mt-2 max-w-prose text-soft">{children}</div>}
    </div>
    {action}
  </div>
);

/** Something a person should read before the rest. */
export const Notice = ({
  kind,
  children,
  ...props
}: ComponentProps<'div'> & { kind: 'good' | 'bad' | 'wait' }) => (
  <div {...props} className="flex gap-3">
    <span aria-hidden className={`w-1 shrink-0 rounded-full ${NOTICE[kind]}`} />
    <div className="min-w-0 py-1">{children}</div>
  </div>
);
const NOTICE = { good: 'bg-good', bad: 'bg-bad', wait: 'tape-wait' };

/** Scrolls sideways on its own when the screen is narrow. */
export const Table = ({
  label,
  headings,
  narrow = false,
  children,
}: {
  label: string;
  headings: string[];
  narrow?: boolean;
  children: ReactNode;
}) => (
  <div className="overflow-x-auto" tabIndex={0} role="group" aria-label={label}>
    <table className={`w-full text-left ${narrow ? '' : 'min-w-3xl'}`}>
      <thead className="text-sm text-soft">
        <tr className="border-b border-control">
          {headings.map((heading) => (
            <th key={heading} scope="col" className="py-2 pr-4 font-normal">
              {heading}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>{children}</tbody>
    </table>
  </div>
);

/** The first cell names the row. */
export const Row = ({ cells }: { cells: ReactNode[] }) => (
  <tr className="border-b border-line hover:bg-panel">
    {cells.map((cell, index) => (
      <td key={index} className={`py-3 pr-4 ${index ? 'whitespace-nowrap' : 'font-semibold'}`}>
        {typeof cell === 'number' ? cell.toLocaleString() : cell}
      </td>
    ))}
  </tr>
);

export const Fact = ({ name, children }: { name: string; children: ReactNode }) => (
  <div>
    <dt className="text-sm text-soft">{name}</dt>
    <dd>{children}</dd>
  </div>
);

export function Bullets({
  title,
  items,
  heading: Heading = 'h3',
}: {
  title: string;
  items: string[];
  heading?: 'h2' | 'h3';
}) {
  if (!items.length) return null;
  return (
    <section className="max-w-prose">
      <Heading className="mb-3">{title}</Heading>
      <ul className="list-disc space-y-1 pl-5 break-words">
        {items.map((item, index) => (
          <li key={index}>{item}</li>
        ))}
      </ul>
    </section>
  );
}

export function Steps({ title, items }: { title: string; items: string[] }) {
  if (!items.length) return null;
  return (
    <div>
      <h4 className="mb-1 font-semibold">{title}</h4>
      <ol className="list-decimal space-y-1 pl-5">
        {items.map((item, index) => (
          <li key={index}>{item}</li>
        ))}
      </ol>
    </div>
  );
}

/** The browser's own dialog: it traps focus, closes on Escape and gives focus back. */
export function Confirm({
  title,
  action,
  busy,
  error,
  onConfirm,
  onClose,
  children,
}: {
  title: string;
  action: string;
  busy: boolean;
  error: unknown;
  onConfirm: () => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => dialog.current?.showModal(), []);
  return (
    <m.dialog
      ref={dialog}
      initial={{ scale: 0.94, y: 10 }}
      animate={{ scale: 1, y: 0 }}
      transition={{ type: 'spring', stiffness: 520, damping: 34 }}
      aria-labelledby={titleId}
      onClose={onClose}
      className="m-auto w-[min(28rem,calc(100vw-2rem))] rounded-2xl border border-line bg-panel p-6 text-ink shadow-2xl"
    >
      <h2 id={titleId}>{title}</h2>
      <div className="mt-2 space-y-3 text-soft">{children}</div>
      <Failure error={error} />
      <div className="mt-6 flex flex-wrap gap-3">
        <Button kind="danger" disabled={busy} onClick={onConfirm}>
          {action}
        </Button>
        <Button onClick={() => dialog.current?.close()}>Keep it</Button>
      </div>
    </m.dialog>
  );
}
