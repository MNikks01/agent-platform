'use client';
import { useMutation } from '@tanstack/react-query';
import { useParams, useRouter } from 'next/navigation';
import type { ReactNode } from 'react';
import { api, type Execution } from '../lib/api.ts';
import { useCan } from '../lib/queries.ts';
import { Button, Failure } from './ui.tsx';

/** Starts a run of the same agent that compares with the one on screen. */
export function CheckAgain({
  agentId,
  request,
  children,
}: {
  agentId: string;
  request: object;
  children: ReactNode;
}) {
  const { workspaceId, executionId } = useParams<{ workspaceId: string; executionId: string }>();
  const router = useRouter();
  const canRun = useCan('execution:run');
  const start = useMutation({
    mutationFn: () =>
      api<{ data: Execution }>('POST', `/workspaces/${workspaceId}/executions`, {
        agentId,
        input: { ...request, earlierRun: executionId },
      }),
    onSuccess: ({ data }) => router.push(`/w/${workspaceId}/runs/${data.id}`),
  });
  if (!canRun) return null;
  return (
    <>
      <Button onClick={() => start.mutate()} disabled={start.isPending}>
        {children}
      </Button>
      <Failure error={start.error} />
    </>
  );
}
