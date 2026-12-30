'use client';
import { decide } from '@platform/contracts';
import { useMutation } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useRef, type ReactNode } from 'react';
import { api, type Agent, type Execution } from '../lib/api.ts';
import { VERDICT_LABEL } from '../lib/describe.ts';
import { passed, testedModels } from '../lib/evaluations.ts';
import { useAgentSettings, useEvaluations, useWorkspaceId } from '../lib/queries.ts';
import { InputFields, readInput } from './input-form.tsx';
import { Button, Failure } from './ui.tsx';

/** The form of one agent. `children` stand above its fields. */
export function StartRun({ agent, children }: { agent: Agent; children?: ReactNode }) {
  const id = useWorkspaceId();
  const router = useRouter();
  const { data: settings } = useAgentSettings(agent.id);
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
  const fields: object = agent.inputSchema.properties ?? {};
  const schema = settings?.model
    ? {
        ...agent.inputSchema,
        properties: Object.fromEntries(Object.entries(fields).filter(([name]) => name !== 'model')),
      }
    : agent.inputSchema;
  return (
    <form
      aria-label={`Start ${agent.name}`}
      className="space-y-6"
      onSubmit={(event) => {
        event.preventDefault();
        const input = readInput(schema, new FormData(event.currentTarget));
        start.mutate({ agentId: agent.id, input });
      }}
    >
      {children}
      {settings?.enabled === false ? (
        <p>{agent.name} is turned off in this workspace. An owner or admin can turn it on.</p>
      ) : (
        <>
          <InputFields key={agent.id} schema={schema} />
          {settings?.model && (
            <p className="text-sm text-soft">
              It uses <code>{settings.model}</code>, as set for this workspace.
            </p>
          )}
          {'model' in fields && <TestedModels agent={agent} chosen={settings?.model ?? null} />}
          <Failure error={start.error} />
          <Button type="submit" kind="primary" disabled={start.isPending}>
            Start run
          </Button>
        </>
      )}
    </form>
  );
}

/** Nobody knows how well an agent does with a model it was not tested with, so the form says which were. */
function TestedModels({ agent, chosen }: { agent: Agent; chosen: string | null }) {
  const { data } = useEvaluations();
  if (!data) return null;
  const runs = data.find(({ agentId }) => agentId === agent.id)?.runs ?? [];
  const tested = testedModels(runs, agent.version);
  return (
    <div className="max-w-prose space-y-1 text-sm text-soft">
      {chosen && !tested.some(({ model }) => model === chosen) && (
        <p className="text-wait">This version was not tested with {chosen}.</p>
      )}
      <p>
        {tested.length
          ? 'This version was tested only with these models:'
          : 'This version was not tested with any real model.'}
      </p>
      <ul>
        {tested.map((run) => (
          <li key={run.model}>
            <code className="break-words">{run.model}</code>, {passed(run)} of {run.cases.length}{' '}
            cases passed
          </li>
        ))}
      </ul>
    </div>
  );
}

/** What it can do, what it must ask for, and when it stops. */
export function Abilities({ agent }: { agent: Agent }) {
  const { tools, limits } = agent;
  const { data: settings } = useAgentSettings(agent.id);
  const mode = settings?.mode ?? agent.defaultMode;
  return (
    <section aria-labelledby="tools">
      <h2 id="tools">What {agent.name} can do</h2>
      <ul className="mt-3 divide-y divide-line">
        {tools.map((tool) => {
          const verdict = decide(mode, tool);
          return (
            <li key={tool.name} className="py-3">
              <p>{tool.description}</p>
              <p className={`text-sm ${verdict === 'approve' ? 'text-wait' : 'text-soft'}`}>
                {VERDICT_LABEL[verdict]}
              </p>
            </li>
          );
        })}
      </ul>
      <p className="mt-6 text-sm text-soft">
        It stops after {limits.maxSteps} steps, {limits.maxToolCalls} tool calls or{' '}
        {Math.round((limits.maxActiveMs ?? 0) / 60_000)} minutes of work.
      </p>
    </section>
  );
}
