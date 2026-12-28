import { z } from 'zod';
import { clusterProblem } from '../cluster-problem.ts';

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
  /** "climbing": slowly, and since before the incident. */
  state: z.enum(['up', 'down', 'new', 'gone', 'climbing', 'normal']),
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
  /** The query in parts, so that a later run can ask the same again. Absent in older reports. */
  repeat: z
    .object({
      query: z.record(z.string(), z.unknown()),
      labels: z.record(z.string(), z.string()),
    })
    .optional(),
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
  /** The last three come from checking an earlier run again. */
  outcome: z.enum([
    'likely_cause',
    'no_clear_cause',
    'nothing_unusual',
    'recovered',
    'not_recovered',
    'unclear',
  ]),
  summary: z.string(),
  impact: z.string(),
  causes: z.array(incidentCause),
  evidence: z.array(incidentEvidence),
  /** Built by code from the evidence, in order of time. */
  timeline: z.array(z.object({ at: time, text: z.string(), evidence: z.string() })),
  unknowns: z.array(z.string()),
  followUps: z.array(z.string()),
  /** Incidents examined before in which mostly the same things changed. */
  earlier: z
    .array(
      z.object({
        executionId: z.uuid(),
        at: z.iso.datetime(),
        description: z.string(),
        shared: z.array(z.string()),
        cause: z.string().nullable(),
      }),
    )
    .optional(),
  /** What DevOps found in the cluster when it was asked, which is later than the incident. */
  consulted: z
    .object({
      executionId: z.uuid(),
      agentId: z.string(),
      /** Evidence that made the agent ask. */
      because: z.array(z.string()),
      checkedAt: time.nullable(),
      summary: z.string(),
      problems: z.array(
        clusterProblem.pick({
          title: true,
          resource: true,
          level: true,
          facts: true,
          likelyCause: true,
        }),
      ),
      /** Why there is no answer. */
      failure: z.string().nullable(),
    })
    .optional(),
  /** Only when an earlier run was checked again. */
  check: z
    .object({
      of: z.uuid(),
      signals: z.array(
        z.object({
          title: z.string(),
          /** What the earlier run found. */
          was: z.string(),
          verdict: z.enum(['back', 'still', 'unknown']),
          /** What was measured now. */
          text: z.string(),
        }),
      ),
    })
    .optional(),
});
export type IncidentReport = z.output<typeof incidentReport>;
