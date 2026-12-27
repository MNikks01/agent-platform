import { z } from 'zod';

/** What Incident Response returns. The web app shows it. */

const time = z.iso.datetime();

export const incidentEvidence = z.object({
  id: z.string(),
  source: z.enum(['metrics', 'logs']),
  /** `change` is something that was done to the system: a new version, a restart. */
  kind: z.enum(['metric', 'log', 'alert', 'change']),
  title: z.string(),
  /** The query as it was sent, so that a person can repeat it. */
  query: z.string(),
  /** Compared with the time before. Decided by code. */
  state: z.enum(['up', 'down', 'new', 'gone', 'normal']),
  /** When it began to differ. */
  at: time.nullable(),
  /** When it was back to normal, if it was. */
  until: time.nullable(),
  /** Typical value before, and the most extreme one during the incident. */
  before: z.number().nullable(),
  during: z.number().nullable(),
  points: z.array(z.tuple([z.number(), z.number()])),
  /** A log line of this kind, with secrets removed. */
  sample: z.string().nullable(),
});
export type IncidentEvidence = z.output<typeof incidentEvidence>;

export const incidentCause = z.object({
  statement: z.string(),
  /** Decided by code. An investigation that only reads can never confirm a cause. */
  strength: z.enum(['strong', 'weak']),
  /** Why it is not called strong. */
  doubts: z.array(z.string()),
  supports: z.array(z.string()),
  contradicts: z.array(z.string()),
  recommendation: z.string(),
});

export const incidentReport = z.object({
  description: z.string(),
  window: z.object({ from: time, to: time, baselineFrom: time, baselineTo: time }),
  outcome: z.enum(['likely_cause', 'no_clear_cause', 'nothing_unusual']),
  summary: z.string(),
  impact: z.string(),
  causes: z.array(incidentCause),
  evidence: z.array(incidentEvidence),
  /** Built by code from the evidence, in order of time. */
  timeline: z.array(z.object({ at: time, text: z.string(), evidence: z.string() })),
  unknowns: z.array(z.string()),
  followUps: z.array(z.string()),
});
export type IncidentReport = z.output<typeof incidentReport>;
