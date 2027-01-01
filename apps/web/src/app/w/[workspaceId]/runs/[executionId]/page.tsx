'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as m from 'motion/react-m';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useMemo, useState, type ReactNode } from 'react';
import { ApprovalCard } from '../../../../../components/approval-card.tsx';
import { RunTape } from '../../../../../components/charts/run-tape.tsx';
import { ReportFeedback } from '../../../../../components/feedback.tsx';
import { Output } from '../../../../../agents/index.tsx';
import {
  Button,
  Confirm,
  Fact,
  Failure,
  Json,
  Loading,
  Notice,
  PageHead,
  Status,
} from '../../../../../components/ui.tsx';
import { api, type ExecutionDetail } from '../../../../../lib/api.ts';
import { describeInput } from '../../../../../lib/describe.ts';
import { dollars, duration, isActive, when } from '../../../../../lib/format.ts';
import { useAgents, useCan, usePendingApprovals } from '../../../../../lib/queries.ts';
import { toTimeline, type Entry } from '../../../../../lib/timeline.ts';
import { useEvents } from '../../../../../lib/use-events.ts';

export default function Run() {
  const { workspaceId, executionId } = useParams<{ workspaceId: string; executionId: string }>();
  const run = useQuery({
    queryKey: ['execution', workspaceId, executionId],
    queryFn: () =>
      api<{ data: ExecutionDetail }>('GET', `/workspaces/${workspaceId}/executions/${executionId}`),
    select: ({ data }) => data,
  });
  const { data: agents } = useAgents();
  const { events, connection } = useEvents(workspaceId, executionId);
  const { data: pending } = usePendingApprovals();
  const entries = useMemo(() => toTimeline(events), [events]);
  const [arrived] = useState(() => Date.now());
  const [selected, setSelected] = useState<string>();
  if (!run.data) return run.error ? <Failure error={run.error} /> : <Loading shape="page" />;
  const { data } = run;
  const started = events[0]?.createdAt ?? data.createdAt;
  const call = data.toolExecutions.find((tool) => tool.id === selected);
  return (
    <>
      <PageHead
        title={describeInput(data.input)}
        action={isActive(data.status) && <Cancel run={data} />}
      />
      <dl className="mb-10 flex flex-wrap gap-x-10 gap-y-4 border-y border-line py-4">
        <Fact name="Status">
          <span aria-live="polite">
            <Status status={data.status} />
          </span>
        </Fact>
        <Fact name="Agent">
          {agents?.find((agent) => agent.id === data.agentId)?.name ?? data.agentId}
        </Fact>
        {data.parentExecutionId && (
          <Fact name="Asked for by">
            <Link href={`/w/${workspaceId}/runs/${data.parentExecutionId}`}>
              another agent’s run
            </Link>
          </Fact>
        )}
        <Fact name="Started">{when(data.createdAt)}</Fact>
        <Fact name="Working time">{duration(data.usage.activeMs)}</Fact>
        <Fact name="Tokens">{data.usage.tokens.toLocaleString()}</Fact>
        <Fact name="Estimated cost">{dollars(data.usage.estimatedCostUsd)}</Fact>
      </dl>
      {data.error && (
        <div className="mb-10 max-w-prose">
          <Notice kind="bad">{data.error.message}</Notice>
        </div>
      )}
      {data.status === 'COMPLETED' && (
        <section aria-labelledby="result" className="mb-12">
          <h2 id="result" className="sr-only">
            Result
          </h2>
          <Output agentId={data.agentId} value={data.output} />
        </section>
      )}
      {data.status === 'COMPLETED' && (
        <ReportFeedback workspaceId={workspaceId} executionId={executionId} />
      )}
      <RunTape entries={entries} />
      <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <section aria-labelledby="timeline">
          <h2 id="timeline" className="mb-4">
            What happened
          </h2>
          {connection === 'reconnecting' && (
            <p role="status" className="mb-3 text-soft">
              Connection lost. Trying again.
            </p>
          )}
          {connection === 'refused' && (
            <p role="alert" className="mb-3">
              Live updates stopped. Reload the page to continue.
            </p>
          )}
          <ol className="tape">
            {entries.map((entry) => (
              <TimelineRow
                key={entry.key}
                entry={entry}
                sinceStart={Date.parse(entry.at) - Date.parse(started)}
                selected={entry.toolExecutionId !== undefined && entry.toolExecutionId === selected}
                onSelect={setSelected}
                isNew={Date.parse(entry.at) > arrived}
              >
                {entry.childExecutionId ? (
                  <Link href={`/w/${workspaceId}/runs/${entry.childExecutionId}`}>
                    Open the other agent’s run
                  </Link>
                ) : (
                  entry.state === 'waiting' &&
                  pending
                    ?.filter((approval) => approval.id === entry.approvalId)
                    .map((approval) => <ApprovalCard key={approval.id} approval={approval} />)
                )}
              </TimelineRow>
            ))}
          </ol>
        </section>
        <section
          aria-labelledby="evidence"
          className="panel min-w-0 lg:sticky lg:top-6 lg:self-start"
        >
          <h2 id="evidence" className="mb-4">
            {call ? call.tool : 'Details'}
          </h2>
          {call ? (
            <div className="space-y-4">
              <p className="text-soft">
                Acted on {call.target}
                {call.startedAt && `, ${when(call.startedAt)}`}
              </p>
              <Labelled name="Given">
                <Json value={call.input} label="Given" />
              </Labelled>
              {call.error ? (
                <Labelled name="Error">
                  <p className="text-bad">{call.error.message}</p>
                </Labelled>
              ) : (
                <Labelled name="Returned">
                  <Json value={call.output} label="Returned" />
                </Labelled>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              <p className="text-soft">
                Choose a line on the left to see exactly what was sent and what came back.
              </p>
              <Labelled name="The run was started with">
                <Json value={data.input} label="Input" />
              </Labelled>
            </div>
          )}
        </section>
      </div>
    </>
  );
}

const Labelled = ({ name, children }: { name: string; children: ReactNode }) => (
  <div>
    <p className="mb-1 text-sm text-soft">{name}</p>
    {children}
  </div>
);

function TimelineRow({
  entry,
  sinceStart,
  selected,
  onSelect,
  isNew,
  children,
}: {
  entry: Entry;
  sinceStart: number;
  selected: boolean;
  onSelect: (id: string) => void;
  isNew: boolean;
  children: ReactNode;
}) {
  const { toolExecutionId, label, detail, ms, state } = entry;
  const line = (
    <span className="grid grid-cols-[1fr_auto] gap-x-4">
      <span className="min-w-0 break-words">
        <span className={state === 'bad' ? 'text-bad' : ''}>{label}</span>
        {detail && <span className="text-soft"> {detail}</span>}
      </span>
      <span className="text-sm text-soft">
        <span className="sr-only">after </span>
        {duration(sinceStart)}
        {ms !== undefined && <span>, took {duration(ms)}</span>}
      </span>
    </span>
  );
  return (
    <m.li
      // Rows that arrive while someone watches slide in; those already there do not.
      initial={isNew ? { x: -14 } : false}
      animate={{ x: 0 }}
      transition={{ type: 'spring', stiffness: 420, damping: 34 }}
      className="pb-2"
      {...(state === 'waiting' && { 'data-waiting': '' })}
      {...(state === 'bad' && { 'data-bad': '' })}
      {...(state === 'live' && { 'data-live': '' })}
    >
      {toolExecutionId ? (
        <button
          type="button"
          aria-pressed={selected}
          onClick={() => onSelect(toolExecutionId)}
          className="w-full rounded-md px-2 py-1 text-left hover:bg-panel aria-pressed:bg-panel aria-pressed:font-semibold"
        >
          {line}
        </button>
      ) : (
        <div className="px-2 py-1">{line}</div>
      )}
      {children && <div className="my-3 px-2">{children}</div>}
    </m.li>
  );
}

function Cancel({ run }: { run: ExecutionDetail }) {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  const canRun = useCan('execution:run');
  const cache = useQueryClient();
  const [asking, setAsking] = useState(false);
  const cancel = useMutation({
    mutationFn: () => api('POST', `/workspaces/${workspaceId}/executions/${run.id}/cancel`),
    onSuccess: () => {
      setAsking(false);
      return cache.invalidateQueries({ queryKey: ['execution', workspaceId, run.id] });
    },
  });
  if (!canRun) return null;
  if (run.cancelRequested) return <p className="text-soft">Stopping</p>;
  return (
    <>
      <Button kind="danger" onClick={() => setAsking(true)}>
        Cancel run
      </Button>
      {asking && (
        <Confirm
          title="Cancel this run?"
          action="Cancel run"
          busy={cancel.isPending}
          error={cancel.error}
          onConfirm={() => cancel.mutate()}
          onClose={() => setAsking(false)}
        >
          <p>It stops within a few seconds and cannot be continued. What it did so far is kept.</p>
        </Confirm>
      )}
    </>
  );
}
