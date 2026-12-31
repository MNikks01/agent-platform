'use client';
import { GITHUB_API, type IntegrationKind } from '@platform/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, type Integration, type IntegrationCheck } from '../lib/api.ts';
import { when } from '../lib/format.ts';
import { useCan, useIntegrations, useWorkspaceId } from '../lib/queries.ts';
import { Button, Confirm, controlClass, Failure, Field, Loading } from './ui.tsx';

const SYSTEMS: Record<IntegrationKind, { name: string; what: string; example: string }> = {
  prometheus: { name: 'Prometheus', what: 'metrics', example: 'https://prometheus.example.com' },
  loki: { name: 'Loki', what: 'logs', example: 'https://loki.example.com' },
  kubernetes: {
    name: 'Kubernetes',
    what: 'pods and deployments',
    example: 'https://203.0.113.10:6443',
  },
  kubernetes_changes: {
    name: 'Kubernetes restarts',
    what: 'restarts',
    example: 'https://203.0.113.10:6443',
  },
  github: { name: 'GitHub', what: 'private repositories', example: GITHUB_API },
};
type State = Integration['states'][number];
const inWords = ({ ok, problem }: State) => (ok ? 'Works' : `Does not work: ${problem}`);
const SIGN_IN: Record<Integration['credentialType'], string> = {
  none: 'without sign-in',
  basic: 'with a user name and password',
  bearer: 'with a token',
  github_app: 'as a GitHub App',
};

export function Connections() {
  const { data, error } = useIntegrations();
  return (
    <section aria-labelledby="connections" className="panel space-y-6">
      <div className="space-y-2">
        <h2 id="connections">Connected systems</h2>
        <p className="text-soft">
          Incident Response reads metrics and logs from here, Security Analyst reads logs, and
          DevOps reads the cluster. Software Engineering and Architecture Review open private
          repositories on GitHub. The connection for restarts is the only one through which
          something can change: DevOps restarts a workload with it, and only after somebody
          approved.
        </p>
      </div>
      <Failure error={error} />
      {!data && !error && <Loading />}
      {data &&
        (Object.keys(SYSTEMS) as IntegrationKind[]).map((kind) => (
          <System key={kind} kind={kind} current={data.find((item) => item.kind === kind)} />
        ))}
    </section>
  );
}

function System({ kind, current }: { kind: IntegrationKind; current: Integration | undefined }) {
  const { name, what } = SYSTEMS[kind];
  const path = `/workspaces/${useWorkspaceId()}/integrations`;
  const canManage = useCan('integration:manage');
  const cache = useQueryClient();
  const [isEditing, setEditing] = useState(false);
  const [isRemoving, setRemoving] = useState(false);
  const check = useMutation({
    mutationFn: () => api<{ data: IntegrationCheck }>('POST', `${path}/${kind}/check`, {}),
    onSuccess: () => refresh(),
  });
  const refresh = () => cache.invalidateQueries({ queryKey: ['integrations'] });
  const remove = useMutation({
    mutationFn: () => api('DELETE', `${path}/${kind}`),
    onSuccess: async () => {
      setRemoving(false);
      check.reset();
      await refresh();
    },
  });
  const result = check.data?.data;
  return (
    <section aria-labelledby={kind} className="space-y-3 border-t border-line pt-6">
      <h3 id={kind}>{name}</h3>
      {current ? (
        <p className="break-words">
          {current.url}, {SIGN_IN[current.credentialType]}. Saved {when(current.updatedAt)}.
        </p>
      ) : (
        <p className="text-soft">Not connected, so {what} are not available.</p>
      )}
      {current && <States of={current} />}
      <p role="status" className={result && !result.ok ? 'text-bad' : ''}>
        {check.isPending && 'Checking'}
        {result && (result.ok ? `${name} answered.` : `Check failed: ${result.problem}.`)}
      </p>
      <Failure error={check.error} />
      {canManage && !isEditing && (
        <div className="flex flex-wrap gap-3">
          <Button onClick={() => setEditing(true)}>
            {current ? `Replace ${name}` : `Connect ${name}`}
          </Button>
          {current && (
            <>
              <Button disabled={check.isPending} onClick={() => check.mutate()}>
                Check {name}
              </Button>
              <Button kind="danger" onClick={() => setRemoving(true)}>
                Remove {name}
              </Button>
            </>
          )}
        </div>
      )}
      {isEditing && (
        <ConnectForm
          kind={kind}
          path={path}
          url={current?.url}
          onClose={() => setEditing(false)}
          onSaved={async () => {
            setEditing(false);
            await refresh();
            check.mutate();
          }}
        />
      )}
      {isRemoving && (
        <Confirm
          title={`Remove ${name}?`}
          action={`Remove ${name}`}
          busy={remove.isPending}
          error={remove.error}
          onConfirm={() => remove.mutate()}
          onClose={() => setRemoving(false)}
        >
          <p>
            Its address and sign-in details are deleted. Runs that need its {what} go on without
            them.
          </p>
        </Confirm>
      )}
    </section>
  );
}

/** Since when a connection works or fails. A worker checks every few minutes. */
function States({ of: { states, updatedAt } }: { of: Integration }) {
  const [now, ...earlier] = states;
  // A result from before the address or sign-in details changed says nothing about them.
  if (!now || now.checkedAt < updatedAt) {
    return <p className="text-soft">Not checked yet since it was saved.</p>;
  }
  return (
    <>
      <p className="break-words">
        <span className={now.ok ? 'text-good' : 'text-bad'}>{inWords(now)}</span>
        <span className="text-soft">
          , since {when(now.since)}. Last checked {when(now.checkedAt)}.
        </span>
      </p>
      {earlier.length > 0 && (
        <details>
          <summary className="min-h-10 cursor-pointer py-2">Earlier</summary>
          <ul className="space-y-2">
            {earlier.map((state) => (
              <li key={state.since} className="break-words">
                {inWords(state)}
                <span className="text-soft">
                  , {when(state.since)} to {when(state.checkedAt)}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}

function ConnectForm({
  kind,
  path,
  url,
  onClose,
  onSaved,
}: {
  kind: IntegrationKind;
  path: string;
  url: string | undefined;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const { name, example } = SYSTEMS[kind];
  const isGithub = kind === 'github';
  const isCluster = kind.startsWith('kubernetes');
  const [type, setType] = useState<Integration['credentialType']>(
    isGithub ? 'github_app' : isCluster ? 'bearer' : 'none',
  );
  const save = useMutation({
    mutationFn: (body: object) => api('PUT', `${path}/${kind}`, body),
    onSuccess: onSaved,
  });
  const text = (label: string, field: string, kindOf: 'text' | 'password') => (
    <Field label={label}>
      {(ids) => (
        <input
          {...ids}
          name={field}
          type={kindOf}
          required
          autoComplete="off"
          className={controlClass}
        />
      )}
    </Field>
  );
  return (
    <form
      aria-label={`Connect ${name}`}
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        const { url: address, ...details } = Object.fromEntries(new FormData(event.currentTarget));
        save.mutate({
          url: isGithub ? GITHUB_API : address,
          credential: isGithub ? { type, ...details } : details,
        });
      }}
    >
      {isGithub ? (
        <GithubFields />
      ) : (
        <>
          <Field label="Address" hint={`Such as ${example}. A path is kept.`}>
            {(ids) => (
              <input
                {...ids}
                name="url"
                type="url"
                required
                maxLength={500}
                defaultValue={url}
                className={controlClass}
              />
            )}
          </Field>
          <Field
            label="Sign-in"
            hint={
              kind === 'kubernetes_changes'
                ? 'Use the token of a service account of its own that may only get and patch deployments, stateful sets and daemon sets. The runbook of DevOps shows how to make one. It is stored encrypted.'
                : isCluster
                  ? 'Use the token of a service account with the role “view”, which cannot read secrets. It is stored encrypted.'
                  : 'Use an account that can only read. It is stored encrypted.'
            }
          >
            {(ids) => (
              <select
                {...ids}
                name="type"
                value={type}
                onChange={({ target }) => setType(target.value as typeof type)}
                className={controlClass}
              >
                <option value="none">None</option>
                <option value="basic">User name and password</option>
                <option value="bearer">Token</option>
              </select>
            )}
          </Field>
        </>
      )}
      {type === 'basic' && text('User name', 'username', 'text')}
      {type === 'basic' && text('Password', 'password', 'password')}
      {type === 'bearer' && text('Token', 'token', 'password')}
      {type === 'bearer' && (
        <Field
          label="CA certificate"
          hint="Only needed if a private authority signed the certificate of this system, as is usual for Kubernetes."
        >
          {(ids) => (
            <textarea
              {...ids}
              name="certificate"
              rows={4}
              maxLength={20_000}
              spellCheck={false}
              className={`${controlClass} font-mono text-sm`}
            />
          )}
        </Field>
      )}
      <Failure error={save.error} />
      <div className="flex flex-wrap gap-3">
        <Button type="submit" kind="primary" disabled={save.isPending}>
          Save {name}
        </Button>
        <Button onClick={onClose}>Cancel</Button>
      </div>
    </form>
  );
}

function GithubFields() {
  return (
    <>
      <p className="max-w-prose text-soft">
        Make a GitHub App of your own with the permission “Contents: read-only”, install it on the
        repositories the agents may read, and copy these three things. The runbook of Software
        Engineering shows how. Everybody who may start runs here can then have these repositories
        read, and parts of the code go to the model provider.
      </p>
      <Field label="App ID" hint="On the settings page of the App.">
        {(ids) => (
          <input
            {...ids}
            name="appId"
            required
            maxLength={100}
            autoComplete="off"
            className={controlClass}
          />
        )}
      </Field>
      <Field
        label="Installation ID"
        hint="The number at the end of the address when you open the installation."
      >
        {(ids) => (
          <input
            {...ids}
            name="installationId"
            required
            inputMode="numeric"
            pattern="[0-9]+"
            maxLength={20}
            autoComplete="off"
            className={controlClass}
          />
        )}
      </Field>
      <Field
        label="Private key"
        hint="The whole .pem file that GitHub gave you. It is stored encrypted, and never sent to GitHub, a model or a sandbox."
      >
        {(ids) => (
          <textarea
            {...ids}
            name="privateKey"
            required
            rows={5}
            maxLength={10_000}
            spellCheck={false}
            autoComplete="off"
            className={`${controlClass} font-mono text-sm`}
          />
        )}
      </Field>
    </>
  );
}
