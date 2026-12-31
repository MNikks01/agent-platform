import type { AlertNotification, IncidentAlert } from '@platform/contracts';
import { hideSecrets } from '../shared/secrets.ts';

/** Turns alerts into an incident to examine. Whoever writes alert rules writes these texts, so nothing here trusts them. */

/** Of one incident. More would not fit what a model reads. */
const MAX_ALERTS = 100;
const MAX_LABELS = 30;
const MAX_TEXT = 500;
const MAX_DESCRIPTION = 4_000;
/** A rule often waits for minutes before it fires, and the cause comes before the trouble. */
const LEAD_MS = 30 * 60_000;

const short = (text: string) => hideSecrets(text.replace(/\s+/g, ' ').trim()).slice(0, MAX_TEXT);
const cut = (values: Record<string, string>) =>
  Object.fromEntries(
    Object.entries(values)
      .slice(0, MAX_LABELS)
      .map(([name, value]) => [name.slice(0, 100), short(value)]),
  );

/** Everything known about an incident after another message: no alert is listed twice, and none is lost. */
export function keptAlerts(
  known: IncidentAlert[],
  { alerts }: Pick<AlertNotification, 'alerts'>,
): IncidentAlert[] {
  const byId = new Map(known.map((alert) => [`${alert.fingerprint} ${alert.startsAt}`, alert]));
  for (const { fingerprint, status, labels, annotations, startsAt } of alerts) {
    const key = `${fingerprint} ${startsAt}`;
    byId.set(key, {
      fingerprint,
      status,
      labels: cut(labels),
      annotations: cut(annotations),
      startsAt,
    });
  }
  return [...byId.values()].slice(0, MAX_ALERTS);
}

const nameOf = ({ labels }: IncidentAlert) => labels.alertname ?? 'Alert without a name';

function line(alert: IncidentAlert): string {
  const where = Object.entries(alert.labels)
    .filter(([name]) => name !== 'alertname')
    .map(([name, value]) => `${name}=${value}`);
  const { summary, description, message } = alert.annotations;
  const said = [summary, description ?? message].filter(Boolean).join(' ');
  return `- ${nameOf(alert)}${where.length ? ` (${where.join(', ')})` : ''}, since ${alert.startsAt}${said && `: ${said}`}`;
}

/** What a person would have typed to start the agent, from alerts that `keptAlerts` cleaned. */
export function incidentOf(alerts: IncidentAlert[], now: number) {
  const firing = alerts.filter(({ status }) => status === 'firing');
  const names = [...new Set(firing.map(nameOf))];
  const began = Math.min(...firing.map(({ startsAt }) => Date.parse(startsAt)), now);
  const heading = `Alertmanager reported ${firing.length} firing alert${firing.length === 1 ? '' : 's'}. The text below comes from alert rules, not from a person.`;
  return {
    title: names.join(', ').slice(0, 200),
    input: {
      description: [heading, ...firing.map(line)].join('\n').slice(0, MAX_DESCRIPTION),
      startedAt: new Date(began - LEAD_MS).toISOString(),
    },
  };
}
