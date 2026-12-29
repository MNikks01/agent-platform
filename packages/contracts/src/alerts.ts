import { z } from 'zod';

/** Alerts that a workspace's own Alertmanager sends, and what became of them. */

const labels = z.record(z.string(), z.string());

/** Version 4 of what Alertmanager posts to a webhook. Only what is used is checked. */
export const alertNotification = z.object({
  version: z.literal('4'),
  /** The same for every message about one group of alerts. */
  groupKey: z.string().min(1).max(20_000),
  status: z.enum(['firing', 'resolved']),
  alerts: z
    .array(
      z.object({
        status: z.enum(['firing', 'resolved']),
        labels,
        annotations: labels.default({}),
        startsAt: z.iso.datetime({ offset: true }),
        fingerprint: z.string().min(1).max(200),
      }),
    )
    .min(1)
    .max(1_000),
});
export type AlertNotification = z.output<typeof alertNotification>;

export const incidentAlert = z.object({
  fingerprint: z.string(),
  status: z.enum(['firing', 'resolved']),
  labels,
  annotations: labels,
  startsAt: z.string(),
});
export type IncidentAlert = z.output<typeof incidentAlert>;

export const alertOverview = z.object({
  /** Null: no key was made, so no alert is taken in. */
  source: z
    .object({
      createdAt: z.iso.datetime(),
      /** Runs start in this person's name, with this person's rights. */
      person: z.string(),
      /** False once that person may not start runs here any more. */
      works: z.boolean(),
    })
    .nullable(),
  incidents: z.array(
    z.object({
      id: z.uuid(),
      title: z.string(),
      firstAt: z.iso.datetime(),
      lastAt: z.iso.datetime(),
      resolvedAt: z.iso.datetime().nullable(),
      /** How often Alertmanager wrote about it. */
      notifications: z.number(),
      alerts: z.array(incidentAlert),
      executionId: z.uuid().nullable(),
      /** Why no run was started. */
      problem: z.string().nullable(),
    }),
  ),
});
/** The only time the key is shown. */
export const alertKey = z.object({ key: z.string(), address: z.url() });
