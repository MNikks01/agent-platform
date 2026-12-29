import { z } from 'zod';

/** What the Security Analyst returns. The web app shows it. */

const time = z.iso.datetime();
const texts = z.array(z.string());

export const SEVERITIES = ['low', 'medium', 'high', 'critical'] as const;
export type Severity = (typeof SEVERITIES)[number];

export const securityFinding = z.object({
  id: z.string(),
  kind: z.enum([
    'password_guessing',
    'password_spraying',
    'sign_in_after_failures',
    'new_address',
    'privilege_granted',
    'first_admin_command',
    'repeated_denials',
    'protection_weakened',
    'token_reused',
    'token_guessing',
  ]),
  text: z.string(),
  from: time,
  to: time,
  /** Events behind it. Only some of them are listed. */
  count: z.number(),
  identities: texts,
  addresses: texts,
  resources: texts,
  events: z.array(z.object({ at: time, source: z.string(), text: z.string() })),
});
export type SecurityFinding = z.output<typeof securityFinding>;

export const securityIncident = z.object({
  id: z.string(),
  title: z.string(),
  /** Severity and how good the evidence is are kept apart. Code decides both. */
  severity: z.enum(SEVERITIES),
  score: z.number(),
  factors: z.array(z.object({ reason: z.string(), points: z.number() })),
  evidence: z.enum(['strong', 'weak']),
  identities: texts,
  addresses: texts,
  resources: texts,
  /** In order of time. */
  findings: texts,
  explanation: z.string(),
  harmlessExplanation: z.string(),
  containment: texts,
  recovery: texts,
  /** Earlier reviews in which the same identity or address stood out. Found by code. */
  earlier: z
    .array(z.object({ executionId: z.uuid(), at: time, title: z.string(), shared: texts }))
    .optional(),
});
export type SecurityIncident = z.output<typeof securityIncident>;

export const securityReport = z.object({
  description: z.string(),
  window: z.object({ from: time, to: time, baselineFrom: time }),
  summary: z.string(),
  sources: z.array(
    z.object({
      name: z.string(),
      state: z.enum(['read', 'partly_read', 'unavailable']),
      events: z.number(),
      note: z.string(),
    }),
  ),
  incidents: z.array(securityIncident),
  findings: z.array(securityFinding),
  /** Only when it was asked for. Then nothing else was examined, and code wrote all of it. */
  containment: z
    .object({
      member: z.string(),
      /** `not_done` also covers a request that was rejected or that nobody decided in time. */
      outcome: z.enum(['done', 'not_verified', 'not_done']),
      text: z.string(),
      at: time.nullable(),
      notCovered: texts,
    })
    .optional(),
  unknowns: texts,
  followUps: texts,
});
export type SecurityReport = z.output<typeof securityReport>;
