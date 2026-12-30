'use client';
import { MODES, type AgentSettings as Settings } from '@platform/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, type Agent } from '../lib/api.ts';
import { MODE_LABEL } from '../lib/describe.ts';
import { useAgentSettings, useCan, useWorkspaceId } from '../lib/queries.ts';
import { Button, controlClass, Failure, Field } from './ui.tsx';

/** What this workspace allows one agent. Everyone may read it; owners and admins change it. */
export function AgentSettings({ agent }: { agent: Agent }) {
  const { data, error } = useAgentSettings(agent.id);
  return (
    <section aria-labelledby="settings" className="panel max-w-3xl">
      <h2 id="settings">Settings in this workspace</h2>
      <p className="mt-3 mb-6 max-w-prose text-soft">
        They apply to new runs. A run in progress keeps the settings it started with, but a stricter
        mode applies to it at once. Limits can only be lower than the agent’s own.
      </p>
      <Failure error={error} />
      {/* A new version brings a new form, so it never shows values that were replaced. */}
      {data && <SettingsForm key={data.version} agent={agent} settings={data} />}
    </section>
  );
}

function SettingsForm({ agent, settings }: { agent: Agent; settings: Settings }) {
  const id = useWorkspaceId();
  const cache = useQueryClient();
  const canUpdate = useCan('workspace:update');
  const reload = () => cache.invalidateQueries({ queryKey: ['agent-settings', id] });
  const save = useMutation({
    mutationFn: (change: object) =>
      api('PUT', `/workspaces/${id}/agent-settings/${encodeURIComponent(agent.id)}`, change),
    onSuccess: reload,
  });
  const { limits } = agent;
  return (
    <form
      aria-label={`Settings of ${agent.name}`}
      className="space-y-6"
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const text = (name: string) => {
          const value = form.get(name);
          return typeof value === 'string' ? value.trim() : '';
        };
        const number = (name: string) => (text(name) ? Number(text(name)) : null);
        save.mutate({
          version: settings.version,
          enabled: form.get('enabled') === 'on',
          mode: text('mode'),
          model: text('model') || null,
          maxTokens: number('maxTokens'),
          maxMinutes: number('maxMinutes'),
          maxCostUsd: number('maxCostUsd'),
        });
      }}
    >
      <fieldset disabled={!canUpdate || save.isPending} className="space-y-6">
        <Field label="Turned on" hint="Turning it off stops new runs. Cancel those in progress.">
          {(ids) => (
            <input
              {...ids}
              name="enabled"
              type="checkbox"
              defaultChecked={settings.enabled}
              className="block size-5"
            />
          )}
        </Field>
        <Field
          label="What it may do"
          hint="The list of what it can do, above, shows the effect. A change outside its sandbox always needs approval."
        >
          {(ids) => (
            <select {...ids} name="mode" defaultValue={settings.mode} className={controlClass}>
              {MODES.map((mode) => (
                <option key={mode} value={mode}>
                  {MODE_LABEL[mode]}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field
          label="Model for every run"
          hint="Such as anthropic/claude-sonnet-5-6. Left empty, whoever starts a run chooses."
        >
          {(ids) => (
            <input
              {...ids}
              name="model"
              maxLength={100}
              defaultValue={settings.model ?? ''}
              className={controlClass}
            />
          )}
        </Field>
        <div className="grid gap-6 sm:grid-cols-3">
          <Field
            label="Most dollars for one run"
            hint="Estimated from list prices. The last answer can pass it. Models without a known price are refused."
          >
            {(ids) => (
              <input
                {...ids}
                name="maxCostUsd"
                type="number"
                min={0.01}
                max={10_000}
                step={0.01}
                defaultValue={settings.maxCostUsd ?? ''}
                className={controlClass}
              />
            )}
          </Field>
          <Field
            label="Most tokens for one run"
            hint={`The agent’s own limit is ${limits.maxTokens?.toLocaleString('en')}.`}
          >
            {(ids) => (
              <input
                {...ids}
                name="maxTokens"
                type="number"
                min={1000}
                max={limits.maxTokens}
                defaultValue={settings.maxTokens ?? ''}
                className={controlClass}
              />
            )}
          </Field>
          <Field
            label="Most minutes of work for one run"
            hint={`The agent’s own limit is ${Math.round((limits.maxActiveMs ?? 0) / 60_000)}.`}
          >
            {(ids) => (
              <input
                {...ids}
                name="maxMinutes"
                type="number"
                min={1}
                max={Math.round((limits.maxActiveMs ?? 0) / 60_000)}
                defaultValue={settings.maxMinutes ?? ''}
                className={controlClass}
              />
            )}
          </Field>
        </div>
        {canUpdate && (
          <Button type="submit" kind="primary">
            Save settings
          </Button>
        )}
      </fieldset>
      {!canUpdate && <p className="text-soft">Only owners and admins can change these.</p>}
      <Failure error={save.error} />
      <p role="status" className="text-sm text-soft">
        {settings.changedAt &&
          `Version ${settings.version}, saved ${new Date(settings.changedAt).toLocaleString()}.`}
      </p>
    </form>
  );
}
