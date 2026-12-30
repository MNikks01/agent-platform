'use client';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { api, type Approval } from '../lib/api.ts';
import { when } from '../lib/format.ts';
import { useCan, useWorkspaceId } from '../lib/queries.ts';
import { Button, Failure, Json } from './ui.tsx';

/** The exact operation first. The agent's own words come after, and are labelled as such. */
export function ApprovalCard({ approval, linkToRun }: { approval: Approval; linkToRun?: boolean }) {
  const id = useWorkspaceId();
  const cache = useQueryClient();
  const canDecide = useCan('approval:decide');
  const decide = useMutation({
    mutationFn: (decision: 'approve' | 'reject') =>
      api('POST', `/workspaces/${id}/approvals/${approval.id}/decision`, { decision }),
    onSettled: () => cache.invalidateQueries({ predicate: ({ queryKey }) => queryKey[1] === id }),
  });
  return (
    <article className="flex max-w-3xl gap-4 rounded-xl bg-wait-ground py-5 pr-5 pl-4">
      {/* Within a run the tape beside it already shows that it waits. */}
      {linkToRun && <span aria-hidden className="tape-wait w-1 shrink-0 rounded-full" />}
      <div className="min-w-0 flex-1 space-y-4">
        <h2 className="break-words">
          Run <span className="font-mono">{approval.tool}</span> on {approval.target}?
        </h2>
        <div>
          <p className="mb-1 text-sm">It will run with exactly these values:</p>
          <Json value={approval.parameters} label="Parameters" />
        </div>
        <dl className="grid gap-x-6 gap-y-1 sm:grid-cols-[auto_1fr]">
          <dt className="text-sm sm:pt-0.5">Risk</dt>
          <dd>{approval.risk === 'critical' ? 'Critical' : 'High'}</dd>
          {approval.agentReason && (
            <>
              <dt className="text-sm sm:pt-0.5">The agent says why</dt>
              <dd className="break-words">{approval.agentReason}</dd>
            </>
          )}
          {approval.expectedImpact && (
            <>
              <dt className="text-sm sm:pt-0.5">The agent expects</dt>
              <dd className="break-words">{approval.expectedImpact}</dd>
            </>
          )}
          <dt className="text-sm sm:pt-0.5">Decide before</dt>
          <dd>{when(approval.expiresAt)}</dd>
        </dl>
        <Failure error={decide.error} />
        {canDecide ? (
          <div className="flex flex-wrap gap-3">
            <Button
              kind="primary"
              disabled={decide.isPending}
              onClick={() => decide.mutate('approve')}
            >
              Approve once
            </Button>
            <Button disabled={decide.isPending} onClick={() => decide.mutate('reject')}>
              Reject
            </Button>
          </div>
        ) : (
          <p>An owner or admin has to decide.</p>
        )}
        {linkToRun && (
          <p>
            <Link href={`/w/${id}/runs/${approval.executionId}`}>See the run so far</Link>
          </p>
        )}
      </div>
    </article>
  );
}
