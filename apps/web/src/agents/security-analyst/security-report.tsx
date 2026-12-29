import type {
  SecurityFinding,
  SecurityIncident,
  SecurityReport as Report,
} from '@platform/contracts';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { timeOf, when } from '../../lib/format.ts';
import { Bullets, Steps } from '../../components/ui.tsx';

const SEVERITY: Record<SecurityIncident['severity'], string> = {
  critical: 'Critical',
  high: 'High',
  medium: 'Medium',
  low: 'Low',
};
const STATE: Record<Report['sources'][number]['state'], string> = {
  read: 'Read',
  partly_read: 'Partly read',
  unavailable: 'Not available',
};
const isSerious = ({ severity }: SecurityIncident) =>
  severity === 'critical' || severity === 'high';

/** The worst first. How bad it is and how sure we are stand apart, because they are not the same. */
export function SecurityReport({ report }: { report: Report }) {
  const { window, incidents, sources, containment } = report;
  if (containment) return <Containment containment={containment} />;
  const findings = new Map(report.findings.map((finding) => [finding.id, finding]));
  return (
    <div className="space-y-10">
      <div className="max-w-prose space-y-3">
        <p className="text-lg font-semibold">
          {incidents.length === 0
            ? 'No known pattern of attack was found.'
            : `${incidents.length === 1 ? 'One thing needs' : `${incidents.length} things need`} a look.`}
        </p>
        <p className="whitespace-pre-line">{report.summary}</p>
        <p className="text-sm text-soft">
          Examined {when(window.from)} to {when(window.to)}. Compared with the time since{' '}
          {when(window.baselineFrom)}.
        </p>
      </div>
      {incidents.map((incident) => (
        <Incident
          key={incident.id}
          incident={incident}
          findings={incident.findings.flatMap((id) => findings.get(id) ?? [])}
        />
      ))}
      <section className="max-w-prose">
        <h3 className="mb-3">What was read</h3>
        <dl className="space-y-3">
          {sources.map(({ name, state, note, events }) => (
            <div key={name}>
              <dt className="font-semibold">{name}</dt>
              <dd className="break-words">
                {STATE[state]}
                {state !== 'unavailable' && `, ${events.toLocaleString()} events`}. {note}
              </dd>
            </div>
          ))}
        </dl>
      </section>
      <Bullets title="Not known" items={report.unknowns} />
      <Bullets title="Follow-up work" items={report.followUps} />
    </div>
  );
}

const OUTCOME: Record<NonNullable<Report['containment']>['outcome'], [string, string]> = {
  done: ['Ended, and checked', 'text-good'],
  not_verified: ['Not certain', 'text-bad'],
  not_done: ['Not done', 'text-wait'],
};

function Containment({ containment }: { containment: NonNullable<Report['containment']> }) {
  const { member, outcome, text, at, notCovered } = containment;
  const [label, color] = OUTCOME[outcome];
  return (
    <div className="max-w-prose space-y-5">
      <h3 className="break-words">Sessions of {member} in this workspace</h3>
      <p>
        <span className={`font-semibold ${color}`}>{label}</span>
        {at && `, ${when(at)}`}. {text}
      </p>
      <p className="text-sm text-soft">Nothing else was examined in this run.</p>
      <Bullets title="What this does not do" items={notCovered} />
    </div>
  );
}

function Incident({
  incident,
  findings,
}: {
  incident: SecurityIncident;
  findings: SecurityFinding[];
}) {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  const { id, title, severity, score, factors, evidence, earlier = [] } = incident;
  return (
    <section aria-labelledby={id} className="space-y-5 border-t border-line pt-6">
      <div className="max-w-prose space-y-1">
        <h3 id={id}>{title}</h3>
        <p>
          <span className={`font-semibold ${isSerious(incident) ? 'text-bad' : ''}`}>
            {SEVERITY[severity]} severity
          </span>
          .{' '}
          {evidence === 'strong'
            ? 'Several kinds of evidence point the same way.'
            : 'Only one kind of evidence, so it may well be harmless.'}
        </p>
        <details className="text-sm">
          <summary className="cursor-pointer text-soft">Why {score} of 100 points</summary>
          <ul className="mt-2 space-y-1">
            {factors.map(({ reason, points }) => (
              <li key={reason} className="flex justify-between gap-6">
                <span>{reason}</span>
                <span>{points > 0 ? `+${points}` : points}</span>
              </li>
            ))}
          </ul>
        </details>
      </div>
      <div className="grid gap-x-12 gap-y-5 lg:grid-cols-2">
        <div className="max-w-prose space-y-4">
          <Names title="Identities" names={incident.identities} />
          <Names title="Addresses" names={incident.addresses} />
          <Names title="Resources" names={incident.resources} />
          {incident.explanation && <p>{incident.explanation}</p>}
          {incident.harmlessExplanation && (
            <p>
              <span className="font-semibold">It could be harmless: </span>
              {incident.harmlessExplanation}
            </p>
          )}
          {earlier.length > 0 && (
            <div>
              <h4 className="font-semibold">Stood out before</h4>
              <ul className="space-y-1">
                {earlier.map(({ executionId, at, title: what, shared }, index) => (
                  <li key={index} className="break-words">
                    <Link href={`/w/${workspaceId}/runs/${executionId}`}>{when(at)}</Link>: {what} (
                    {shared.join(', ')})
                  </li>
                ))}
              </ul>
              <p className="text-sm text-soft">The same name does not prove a connection.</p>
            </div>
          )}
          <Steps title="Consider now" items={incident.containment} />
          <Steps title="Afterwards" items={incident.recovery} />
        </div>
        <ol aria-label="What happened, in order" className="space-y-4 border-l-2 border-line pl-5">
          {findings.map((finding) => (
            <li key={finding.id} className="space-y-1">
              <p className="text-sm text-soft">
                {when(finding.from)}
                {finding.to !== finding.from && ` to ${when(finding.to)}`}
              </p>
              <p>{finding.text}</p>
              <Events finding={finding} />
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

function Names({ title, names }: { title: string; names: string[] }) {
  if (!names.length) return null;
  return (
    <p className="break-words">
      <span className="font-semibold">{title}: </span>
      {names.join(', ')}
    </p>
  );
}

/** Written by strangers, so it is shown as quoted text and never as part of our own words. */
function Events({ finding: { events, count, id } }: { finding: SecurityFinding }) {
  return (
    <details className="text-sm">
      <summary className="cursor-pointer text-soft">
        Evidence ({events.length < count ? `${events.length} of ${count}` : count})
      </summary>
      <div
        role="region"
        tabIndex={0}
        aria-label={`Evidence of finding ${id.slice(1)}`}
        className="mt-2 max-h-72 overflow-auto rounded-md bg-panel p-3 font-mono"
      >
        {events.map(({ at, text }, index) => (
          <p key={index} className="break-words">
            <span className="text-soft">{timeOf(at)}</span> {text}
          </p>
        ))}
      </div>
    </details>
  );
}
