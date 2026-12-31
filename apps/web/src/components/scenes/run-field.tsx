'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { Execution } from '../../lib/api.ts';
import { describeInput } from '../../lib/describe.ts';
import { duration, STATUS_LABEL } from '../../lib/format.ts';
import { useAgentName, useWorkspaceId } from '../../lib/queries.ts';
import { Legend } from '../charts/figure.tsx';
import type { Anchor, RunField as Field } from './run-field-scene.ts';

const NARROW = '(width < 40rem)';
const watchWidth = (changed: () => void) => {
  const query = matchMedia(NARROW);
  query.addEventListener('change', changed);
  return () => query.removeEventListener('change', changed);
};

/** The newest runs as blocks. Every one of them is also in the list of runs, which needs no eyes. */
export function RunField({ runs: all }: { runs: Execution[] }) {
  const narrow = useSyncExternalStore(
    watchWidth,
    () => matchMedia(NARROW).matches,
    () => false,
  );
  const id = useWorkspaceId();
  const router = useRouter();
  const nameOf = useAgentName();
  const host = useRef<HTMLDivElement>(null);
  const [field, setField] = useState<Field | null>();
  const [lanes, setLanes] = useState<Anchor[]>([]);
  const [pointed, setPointed] = useState<{ run: number; anchor: Anchor } | null>(null);
  const runs = narrow ? all.slice(0, 20) : all;
  // The scene keeps its callbacks, so they read the newest runs through here.
  const shown = useRef(runs);
  // Asking again every few seconds gives new objects with the same content: draw only what changed.
  const content = runs.map((run) => `${run.id} ${run.status} ${run.usage.activeMs}`).join('\n');

  useEffect(() => {
    let made: Field | null = null;
    let left = false;
    void import('./run-field-scene.ts').then(({ createRunField }) => {
      if (left || !host.current) return;
      made = createRunField(host.current, {
        point: setPointed,
        lanes: setLanes,
        open: (run) => router.push(`/w/${id}/runs/${shown.current[run]!.id}`),
      });
      setField(made);
    });
    return () => {
      left = true;
      made?.dispose();
    };
  }, [id, router]);
  useEffect(() => {
    shown.current = runs;
    field?.show(
      runs.map((run) => ({
        id: run.id,
        agentId: run.agentId,
        status: run.status,
        activeMs: run.usage.activeMs,
      })),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `content` stands for `runs`
  }, [field, content]);

  if (field === null) return null;
  const agents = [...new Set(runs.map(({ agentId }) => agentId))].sort();
  const run = pointed ? runs[pointed.run] : undefined;
  return (
    <figure className="panel overflow-hidden">
      <figcaption>
        <h2>{runs.length === 1 ? 'The only run so far' : `The newest ${runs.length} runs`}</h2>
        <p className="mt-1 text-sm text-soft">
          Oldest on the left. A taller block worked longer. A block in slabs waits for a person.
        </p>
      </figcaption>
      <div aria-hidden className="relative -mx-2 h-60 sm:h-72">
        <div ref={host} className="absolute inset-0 touch-pan-y" />
        {lanes.length === agents.length &&
          agents.map((agentId, lane) => (
            <span
              key={agentId}
              className="pointer-events-none absolute hidden max-w-36 -translate-x-full -translate-y-1/2 truncate text-sm text-soft sm:block"
              style={{ left: Math.max(144, lanes[lane]!.x - 24), top: lanes[lane]!.y }}
            >
              {nameOf(agentId)}
            </span>
          ))}
        {pointed && run && (
          <div
            className="pointer-events-none absolute z-10 max-w-64 -translate-x-1/2 -translate-y-full rounded-md border border-line bg-raised px-3 py-1.5 shadow-lg"
            style={{
              left: `clamp(8rem, ${pointed.anchor.x}px, calc(100% - 8rem))`,
              top: Math.max(76, pointed.anchor.y - 8),
            }}
          >
            <span className="block truncate font-semibold">{describeInput(run.input)}</span>
            <span className="block text-sm">
              {STATUS_LABEL[run.status]}, worked {duration(run.usage.activeMs)}
            </span>
            <span className="block text-sm text-soft">{nameOf(run.agentId)}</span>
          </div>
        )}
      </div>
      <Legend
        items={[
          { name: 'Finished', tone: 'main' },
          { name: 'Failed', tone: 'bad' },
          { name: 'Cancelled', tone: 'quiet' },
          { name: 'Waits for a person', tone: 'wait' },
        ]}
      />
    </figure>
  );
}
