import type {
  ClusterProblem,
  DevopsReport as Report,
  PlannedChange,
  Restart,
  Rollout,
} from '@platform/contracts';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { when } from '../../lib/format.ts';
import { CheckAgain } from '../../components/check-again.tsx';
import { Bullets, Steps } from '../../components/ui.tsx';

const LEVEL: Record<ClusterProblem['level'], string> = {
  broken: 'Not working',
  degraded: 'Partly working',
  advice: 'Works, but at risk',
};
const ACTION: Record<PlannedChange['action'], string> = {
  create: 'Create',
  update: 'Change',
  delete: 'Delete',
  replace: 'Replace',
  forget: 'Stop managing',
};

/** What code found comes first in each part. What the model made of it is named as such. */
export function DevopsReport({ report }: { report: Report }) {
  const { cluster, plan } = report;
  return (
    <div className="space-y-10">
      <div className="max-w-prose space-y-3">
        <p className="whitespace-pre-line">{report.summary}</p>
        {cluster && (
          <p className="text-sm text-soft">
            Looked at {cluster.workloads} workloads and {cluster.pods} pods in{' '}
            {cluster.namespace ? `the namespace ${cluster.namespace}` : 'the whole cluster'},{' '}
            {when(cluster.checkedAt)}.
          </p>
        )}
        {cluster && cluster.problems.length > 0 && (
          <CheckAgain agentId="devops" request={{}}>
            Check which are gone
          </CheckAgain>
        )}
      </div>
      {report.restart && <RestartResult restart={report.restart} />}
      {report.since && <Since since={report.since} />}
      {cluster?.problems.map((problem) => (
        <Problem key={problem.id} problem={problem} />
      ))}
      {report.rollout && <RolloutPlan rollout={report.rollout} />}
      {plan && <Plan plan={plan} />}
      <Bullets title="Not known" items={report.unknowns} />
      <Bullets title="Follow-up work" items={report.followUps} />
    </div>
  );
}

const PARTS = [
  ['still', 'Still there'],
  ['added', 'New'],
  ['gone', 'No longer found'],
] as const;

function Since({ since }: { since: NonNullable<Report['since']> }) {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  return (
    <section aria-labelledby="since" className="max-w-prose space-y-4">
      <h3 id="since">
        Compared with{' '}
        <Link href={`/w/${workspaceId}/runs/${since.executionId}`}>{when(since.checkedAt)}</Link>
      </h3>
      {!since.isCertain && (
        <p className="text-wait">
          Part of the cluster could not be read, so what is no longer found may only be hidden.
        </p>
      )}
      <Compared with={since} />
    </section>
  );
}

function Compared({
  with: result,
}: {
  with: Pick<NonNullable<Report['since']>, 'gone' | 'still' | 'added'>;
}) {
  return PARTS.filter(([part]) => result[part].length > 0).map(([part, title]) => (
    <Bullets
      key={part}
      title={title}
      items={result[part].map(({ title: what, resource }) => `${what}: ${resource}`)}
    />
  ));
}

const OUTCOME: Record<Restart['outcome'], [string, string]> = {
  finished: ['Restarted', 'text-good'],
  unfinished: ['Restarted, but not working', 'text-bad'],
  not_done: ['Not restarted', 'text-wait'],
};

function RestartResult({ restart }: { restart: Restart }) {
  const { resource, outcome, text, at, checks, problems } = restart;
  const [label, color] = OUTCOME[outcome];
  return (
    <section aria-labelledby="restart" className="max-w-prose space-y-5 border-t border-line pt-6">
      <div className="space-y-1">
        <h3 id="restart" className="break-words">
          Restart of {resource}
        </h3>
        <p>
          <span className={`font-semibold ${color}`}>{label}</span>
          {at && `, ${when(at)}`}. {text}
        </p>
      </div>
      <Checks title="Checked before" checks={checks} />
      {problems && (
        <>
          <h4 className="font-semibold">Problems in the namespace, compared with before</h4>
          {!problems.isCertain && (
            <p className="text-wait">
              Part of the cluster could not be read, so what is no longer found may only be hidden.
            </p>
          )}
          <Compared with={problems} />
          {PARTS.every(([part]) => !problems[part].length) && <p>None before and none after.</p>}
        </>
      )}
    </section>
  );
}

const CHECK: Record<Rollout['checks'][number]['state'], string> = {
  blocked: 'In the way',
  warning: 'Look at this',
  unknown: 'Not known',
  ok: 'Fine',
};

function RolloutPlan({ rollout }: { rollout: Rollout }) {
  const { kind, resource, from, to, changes, differs, checks, steps, undo } = rollout;
  return (
    <section aria-labelledby="rollout" className="max-w-prose space-y-5 border-t border-line pt-6">
      <div className="space-y-1">
        <h3 id="rollout">
          {kind === 'deploy' ? 'Plan for the new version' : 'Plan for going back'}
        </h3>
        <p className="break-words">
          {resource}
          {from && `, now at revision ${from}`}
          {to && `, back to revision ${to}`}. Nothing was carried out.
        </p>
      </div>
      <ul className="space-y-1">
        {changes.map(({ container, before, after }) => (
          <li key={container} className="break-all">
            {container}: from <code>{before}</code> to <code>{after}</code>
          </li>
        ))}
      </ul>
      {differs.length > 0 && <Bullets title="What else would change back" items={differs} />}
      <Checks title="Before you start" checks={checks} />
      {steps.length > 0 && <Commands title="Steps" items={steps} />}
      {undo.length > 0 && <Commands title="Way back" items={undo} />}
    </section>
  );
}

function Checks({ title, checks }: { title: string; checks: Rollout['checks'] }) {
  return (
    <div>
      <h4 className="mb-2 font-semibold">{title}</h4>
      <ul className="list-disc space-y-1 pl-5">
        {checks.map(({ state, text }) => (
          <li key={text}>
            <span className={`font-semibold ${state === 'blocked' ? 'text-bad' : ''}`}>
              {CHECK[state]}
            </span>
            : {text}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Commands({ title, items }: { title: string; items: Rollout['steps'] }) {
  return (
    <div>
      <h4 className="mb-2 font-semibold">{title}</h4>
      <ol className="list-decimal space-y-2 pl-5">
        {items.map(({ text, command }) => (
          <li key={text}>
            {text}
            {command && <code className="mt-1 block break-words">{command}</code>}
          </li>
        ))}
      </ol>
    </div>
  );
}

function Problem({ problem }: { problem: ClusterProblem }) {
  const { id, title, level, resource, facts, log, likelyCause, fix, confirm } = problem;
  return (
    <section aria-labelledby={id} className="space-y-4 border-t border-line pt-6">
      <div className="space-y-1">
        <h3 id={id}>{title}</h3>
        <p className="break-words">
          <span className={`font-semibold ${level === 'advice' ? '' : 'text-bad'}`}>
            {LEVEL[level]}
          </span>
          : {resource}
        </p>
      </div>
      <div className="grid gap-x-12 gap-y-5 lg:grid-cols-2">
        <div className="min-w-0 space-y-3">
          <h4 className="font-semibold">What the cluster reports</h4>
          <ul className="list-disc space-y-1 pl-5">
            {facts.map((fact) => (
              <li key={fact} className="break-words">
                {fact}
              </li>
            ))}
          </ul>
          {log && log.lines.length > 0 && (
            <details className="text-sm">
              <summary className="cursor-pointer text-soft">Last log lines</summary>
              <div
                role="region"
                tabIndex={0}
                aria-label={`Log of ${log.container}`}
                className="mt-2 max-h-72 overflow-auto rounded-md bg-panel p-3 font-mono"
              >
                {log.lines.map((line, index) => (
                  <p key={index} className="break-words">
                    {line}
                  </p>
                ))}
              </div>
            </details>
          )}
        </div>
        {likelyCause && (
          <div className="min-w-0 max-w-prose space-y-3 break-words">
            <p>
              <span className="font-semibold">Likely cause: </span>
              {likelyCause}
            </p>
            {confirm && (
              <p>
                <span className="font-semibold">To be sure: </span>
                {confirm}
              </p>
            )}
            <Steps title="What to do" items={fix} />
          </div>
        )}
      </div>
    </section>
  );
}

function Plan({ plan }: { plan: NonNullable<Report['plan']> }) {
  const { counts, changes, left, drift, advice } = plan;
  const total = Object.values(counts).reduce((sum, count) => sum + count, 0);
  const critical = changes.filter(({ level }) => level === 'critical').length;
  return (
    <section aria-labelledby="plan" className="space-y-5 border-t border-line pt-6">
      <div className="space-y-1">
        <h3 id="plan">Terraform plan</h3>
        <p className={critical ? 'font-semibold text-bad' : ''}>
          {critical
            ? `${critical} of ${total} planned changes ${critical === 1 ? 'is' : 'are'} critical.`
            : `None of the ${total} planned changes matches a known danger. That is no proof that it is safe.`}
        </p>
      </div>
      <Steps title="Before you apply it" items={advice} />
      <ul className="space-y-4">
        {changes.map(({ address, action, level, risks, changed }) => (
          <li key={address} className="space-y-1">
            <p className="break-words">
              <span className={`font-semibold ${level === 'critical' ? 'text-bad' : ''}`}>
                {ACTION[action]}
              </span>{' '}
              <span className="font-mono text-sm">{address}</span>
            </p>
            {risks.length > 0 && <p>{risks.join(' ')}</p>}
            {changed.length > 0 && (
              <p className="break-words text-sm text-soft">Changes: {changed.join(', ')}</p>
            )}
          </li>
        ))}
      </ul>
      {left > 0 && <p>{left} less risky changes are not listed.</p>}
      <Bullets
        title="Changed outside Terraform"
        items={drift.map(({ address, changed }) =>
          changed.length ? `${address}: ${changed.join(', ')}` : address,
        )}
      />
    </section>
  );
}
