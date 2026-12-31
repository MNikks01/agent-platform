import type { AlertNotification } from '@platform/contracts';
import { expect, it } from 'vitest';
import { createIncidentAgent } from './incident.ts';
import { incidentOf, keptAlerts } from './alerts.ts';

const startsAt = '2026-12-29T10:00:00.000Z';
const now = Date.parse('2026-12-29T10:06:00.000Z');
type Alert = AlertNotification['alerts'][number];
const alert = (more: Partial<Alert> = {}): Alert => ({
  status: 'firing',
  labels: { alertname: 'HighErrorRate', service: 'checkout' },
  annotations: { summary: 'More than 5% of requests fail' },
  startsAt,
  fingerprint: 'a',
  ...more,
});

it('describes an incident that the agent takes, and looks before the alert', () => {
  const { title, input } = incidentOf(keptAlerts([], { alerts: [alert()] }), now);
  expect(title).toBe('HighErrorRate');
  expect(input.startedAt).toBe('2026-12-29T09:30:00.000Z');
  expect(input.description).toContain('service=checkout');
  expect(input.description).toContain('More than 5% of requests fail');
  expect(createIncidentAgent().input.safeParse(input).success).toBe(true);
});

it('lists a repeated alert once and keeps those that went away', () => {
  const first = keptAlerts([], { alerts: [alert(), alert({ fingerprint: 'b' })] });
  const next = keptAlerts(first, { alerts: [alert({ status: 'resolved' })] });
  expect(next.map(({ fingerprint, status }) => [fingerprint, status])).toEqual([
    ['a', 'resolved'],
    ['b', 'firing'],
  ]);
});

it('hides secrets, and cuts what is too long', () => {
  const secret = ['ghp', 'a1'.repeat(18)].join('_');
  const alerts = Array.from({ length: 200 }, (_, i) =>
    alert({ fingerprint: `${i}`, annotations: { summary: `${secret} ${'x'.repeat(5_000)}` } }),
  );
  const kept = keptAlerts([], { alerts });
  expect(kept).toHaveLength(100);
  expect(JSON.stringify(kept)).not.toContain(secret);
  const { input } = incidentOf(kept, now);
  expect(createIncidentAgent().input.safeParse(input).success).toBe(true);
});
