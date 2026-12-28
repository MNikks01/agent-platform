import { z } from 'zod';

/** What Deep Research returns. The web app shows it. */

export const reportSource = z.object({
  id: z.string(),
  url: z.string(),
  title: z.string(),
  /** `outside_period`: published before or after the time asked for, so not used. */
  status: z.enum(['read', 'failed', 'outside_period']),
  /** Why it could not be read. */
  problem: z.string().optional(),
  /** Days on which the page says it was published. Several contradict each other. */
  published: z.array(z.iso.date()).optional(),
  modified: z.iso.date().optional(),
  /** Why to be careful with it. Counted by code; who runs a site is not judged. */
  limits: z.array(z.string()).optional(),
  /** Taken over from an earlier run and not read again. */
  isEarlier: z.boolean().optional(),
});

export const reportClaim = z.object({
  id: z.string(),
  statement: z.string(),
  quote: z.string(),
  sourceId: z.string(),
  /** The quotation occurs in the page. Checked by code. */
  quoted: z.boolean(),
  /** `corroborated`: two different sites say so in their own words. */
  status: z.enum(['corroborated', 'single_source', 'disputed', 'unverified']),
});

export const reportDispute = z.object({ claims: z.array(z.string()), explanation: z.string() });
export const reportParagraph = z.object({ text: z.string(), claims: z.array(z.string()) });

export const researchReport = z.object({
  question: z.string(),
  answer: z.array(reportParagraph),
  sections: z.array(z.object({ heading: z.string(), paragraphs: z.array(reportParagraph) })),
  claims: z.array(reportClaim),
  disputes: z.array(reportDispute),
  sources: z.array(reportSource),
  gaps: z.array(z.string()),
});
export type ResearchReport = z.output<typeof researchReport>;
