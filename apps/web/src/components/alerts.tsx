'use client';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { api, type AlertKey, type AlertOverview } from '../lib/api.ts';
import { when } from '../lib/format.ts';
import { useAlerts, useCan, useWorkspaceId } from '../lib/queries.ts';
import { Button, Confirm, Failure, Loading } from './ui.tsx';

const receiver = (address: string) => `receivers:
  - name: agent-platform
    webhook_configs:
      - url: ${address}
        max_alerts: 100
        http_config:
          authorization:
            credentials_file: /etc/alertmanager/agent-platform-key`;

/** Lets the workspace's own Alertmanager start Incident Response. */
export function Alerts() {
  const path = `/workspaces/${useWorkspaceId()}/alerts/key`;
  const { data, error } = useAlerts();
  const canManage = useCan('integration:manage');
  const cache = useQueryClient();
  const [asking, setAsking] = useState<'replace' | 'remove'>();
  const refresh = () => cache.invalidateQueries({ queryKey: ['alerts'] });
  const make = useMutation({
    mutationFn: () => api<{ data: AlertKey }>('POST', path, {}),
    onSuccess: async () => {
      setAsking(undefined);
      await refresh();
    },
  });
  const remove = useMutation({
    mutationFn: () => api('DELETE', path),
    onSuccess: async () => {
      setAsking(undefined);
      make.reset();
      await refresh();
    },
  });
  const made = make.data?.data;
  const source = data?.source;
  return (
    <section aria-labelledby="alerts" className="max-w-lg space-y-4">
      <h2 id="alerts">Start from alerts</h2>
      <p className="text-soft">
        Your Prometheus Alertmanager can start Incident Response by itself. An alert that repeats
        joins its incident, and each incident starts one run, at most 10 an hour. Every run uses the
        model budget.
      </p>
      <Failure error={error} />
      {!data && !error && <Loading />}
      {data && !source && <p>Off. No alert starts a run.</p>}
      {source && (
        <p className={source.works ? '' : 'text-bad'}>
          {source.works
            ? `On since ${when(source.createdAt)}. Runs start in the name of ${source.person}.`
            : `Not working: ${source.person} made the key and may not start runs here any more. Make a new one.`}
        </p>
      )}
      {made && <NewKey made={made} />}
      {!asking && <Failure error={make.error} />}
      {canManage && data && (
        <div className="flex flex-wrap gap-3">
          <Button
            disabled={make.isPending}
            onClick={() => (source ? setAsking('replace') : make.mutate())}
          >
            {source ? 'Replace the key' : 'Make a key'}
          </Button>
          {source && (
            <Button kind="danger" onClick={() => setAsking('remove')}>
              Turn off
            </Button>
          )}
        </div>
      )}
      {asking === 'replace' && (
        <Confirm
          title="Replace the key?"
          action="Replace the key"
          busy={make.isPending}
          error={make.error}
          onConfirm={() => make.mutate()}
          onClose={() => setAsking(undefined)}
        >
          <p>
            The present key stops working at once. Runs will start in your name from then on. No
            alert starts a run until Alertmanager has the new key.
          </p>
        </Confirm>
      )}
      {asking === 'remove' && (
        <Confirm
          title="Turn off alerts?"
          action="Turn off"
          busy={remove.isPending}
          error={remove.error}
          onConfirm={() => remove.mutate()}
          onClose={() => setAsking(undefined)}
        >
          <p>The key stops working at once. Runs that already started go on.</p>
        </Confirm>
      )}
      {data && data.incidents.length > 0 && <Incidents incidents={data.incidents} />}
    </section>
  );
}

function NewKey({ made: { key, address } }: { made: AlertKey }) {
  const box = 'overflow-x-auto rounded-md border border-line p-4 font-mono text-sm';
  return (
    <div role="status" className="space-y-3">
      <p>
        This key is not shown again. Save it on the machine of Alertmanager, in the file
        /etc/alertmanager/agent-platform-key.
      </p>
      <pre tabIndex={0} aria-label="Key" className={box}>
        {key}
      </pre>
      <p>Then add this receiver to its configuration, and send the alerts you choose to it.</p>
      <pre tabIndex={0} aria-label="Receiver" className={box}>
        {receiver(address)}
      </pre>
    </div>
  );
}

function Incidents({ incidents }: Pick<AlertOverview, 'incidents'>) {
  const workspaceId = useWorkspaceId();
  return (
    <>
      <h3>Latest incidents from alerts</h3>
      <ul className="space-y-4">
        {incidents.map((incident) => (
          <li key={incident.id} className="break-words">
            {incident.executionId ? (
              <Link href={`/w/${workspaceId}/runs/${incident.executionId}`}>{incident.title}</Link>
            ) : (
              incident.title
            )}
            <span className="block text-soft">
              {incident.resolvedAt
                ? `${when(incident.firstAt)} to ${when(incident.resolvedAt)}`
                : `Since ${when(incident.firstAt)}`}
              , {incident.alerts.length} {incident.alerts.length === 1 ? 'alert' : 'alerts'},
              reported {incident.notifications} {incident.notifications === 1 ? 'time' : 'times'}.
            </span>
            {incident.problem && (
              <span className="block text-bad">No run was started: {incident.problem}.</span>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}
