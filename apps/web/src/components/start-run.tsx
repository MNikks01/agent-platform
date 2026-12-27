'use client';
import { useMutation } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useRef, type ReactNode } from 'react';
import { api, type Agent, type Execution } from '../lib/api.ts';
import { useWorkspaceId } from '../lib/queries.ts';
import { InputFields, readInput } from './input-form.tsx';
import { Button, Failure } from './ui.tsx';

/** The form of one agent. `children` stand above its fields. */
export function StartRun({ agent, children }: { agent: Agent; children?: ReactNode }) {
  const id = useWorkspaceId();
  const router = useRouter();
  // The same key for every attempt at this form, so a retry after a lost answer starts no second run.
  const key = useRef<{ body: string; value: string }>(undefined);
  const start = useMutation({
    mutationFn: (request: { agentId: string; input: unknown }) => {
      const body = JSON.stringify(request);
      if (key.current?.body !== body) key.current = { body, value: crypto.randomUUID() };
      return api<{ data: Execution }>('POST', `/workspaces/${id}/executions`, request, {
        'idempotency-key': key.current.value,
      });
    },
    onSuccess: ({ data }) => router.push(`/w/${id}/runs/${data.id}`),
  });
  return (
    <form
      aria-label={`Start ${agent.name}`}
      className="space-y-6"
      onSubmit={(event) => {
        event.preventDefault();
        const input = readInput(agent.inputSchema, new FormData(event.currentTarget));
        start.mutate({ agentId: agent.id, input });
      }}
    >
      {children}
      <InputFields key={agent.id} schema={agent.inputSchema} />
      <Failure error={start.error} />
      <Button type="submit" kind="primary" disabled={start.isPending}>
        Start run
      </Button>
    </form>
  );
}

/** What it can do, what it must ask for, and when it stops. */
export function Abilities({ agent }: { agent: Agent }) {
  const { tools, limits } = agent;
  return (
    <section aria-labelledby="tools">
      <h2 id="tools">What {agent.name} can do</h2>
      <ul className="mt-4 space-y-4">
        {tools.map((tool) => (
          <li key={tool.name}>
            <p>{tool.description}</p>
            <p className={`text-sm ${tool.needsApproval ? 'text-wait' : 'text-soft'}`}>
              {tool.needsApproval ? 'Asks for approval every time' : 'Runs without asking'}
            </p>
          </li>
        ))}
      </ul>
      <p className="mt-6 text-sm text-soft">
        It stops after {limits.maxSteps} steps, {limits.maxToolCalls} tool calls or{' '}
        {Math.round((limits.maxActiveMs ?? 0) / 60_000)} minutes of work.
      </p>
    </section>
  );
}
