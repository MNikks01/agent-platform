'use client';
import { useMutation } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { InputFields, readInput } from '../../../../../components/input-form.tsx';
import { Button, controlClass, Failure, Field, Loading } from '../../../../../components/ui.tsx';
import { api, type Execution } from '../../../../../lib/api.ts';
import { useAgents, useWorkspaceId } from '../../../../../lib/queries.ts';

export default function NewRun() {
  const id = useWorkspaceId();
  const router = useRouter();
  const agents = useAgents();
  const [chosen, setChosen] = useState<string>();
  const agent = agents.data?.find((a) => a.id === chosen) ?? agents.data?.[0];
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
  if (!agent) return agents.error ? <Failure error={agents.error} /> : <Loading />;
  return (
    <div className="grid gap-12 lg:grid-cols-[minmax(0,36rem)_minmax(0,1fr)]">
      <form
        className="space-y-6"
        onSubmit={(event) => {
          event.preventDefault();
          const input = readInput(agent.inputSchema, new FormData(event.currentTarget));
          start.mutate({ agentId: agent.id, input });
        }}
      >
        <h1>Start a run</h1>
        <Field label="Agent" hint={agent.description}>
          {(ids) => (
            <select
              {...ids}
              value={agent.id}
              onChange={(event) => setChosen(event.target.value)}
              className={controlClass}
            >
              {agents.data?.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          )}
        </Field>
        <InputFields key={agent.id} schema={agent.inputSchema} />
        <Failure error={start.error} />
        <Button type="submit" kind="primary" disabled={start.isPending}>
          Start run
        </Button>
      </form>
      <section aria-labelledby="tools" className="lg:pt-16">
        <h2 id="tools">What {agent.name} can do</h2>
        <ul className="mt-4 space-y-4">
          {agent.tools.map((tool) => (
            <li key={tool.name}>
              <p>{tool.description}</p>
              <p className={`text-sm ${tool.needsApproval ? 'text-wait' : 'text-soft'}`}>
                {tool.needsApproval ? 'Asks for approval every time' : 'Runs without asking'}
              </p>
            </li>
          ))}
        </ul>
        <p className="mt-6 text-sm text-soft">
          It stops after {agent.limits.maxSteps} steps, {agent.limits.maxToolCalls} tool calls or{' '}
          {Math.round((agent.limits.maxActiveMs ?? 0) / 60_000)} minutes of work.
        </p>
      </section>
    </div>
  );
}
