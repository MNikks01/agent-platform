import { z } from 'zod';

/** What Architecture Review returns. The web app shows it. */

const circles = z.array(z.array(z.string()));

export const architectureReport = z.object({
  repository: z.string(),
  commit: z.string(),
  summary: z.string(),
  /** Counted by code from the import lines of the source files, without tests. No model had a part in it. */
  structure: z.object({
    files: z.number(),
    lines: z.number(),
    /** A package of a workspace, or a folder. The largest first. */
    components: z.array(
      z.object({
        name: z.string(),
        files: z.number(),
        lines: z.number(),
        /** The components it imports from, the most used first. */
        uses: z.array(z.object({ name: z.string(), imports: z.number() })),
      }),
    ),
    /** How many smaller components were left out. */
    unlisted: z.number(),
    /** Files that need each other in a circle. Imports marked as types only do not count. */
    fileCircles: circles,
    componentCircles: circles,
    mostNeeded: z.array(z.object({ path: z.string(), by: z.number() })),
    mostNeeding: z.array(z.object({ path: z.string(), needs: z.number() })),
    largest: z.array(z.object({ path: z.string(), lines: z.number() })),
    /** Relative imports whose file was not found. */
    unresolved: z.number(),
  }),
  /** The components as a Mermaid flowchart, made from `structure`. */
  diagram: z.string(),
  /** Judged by the model. The first ones are the most severe, and among those the cheapest to repair. */
  findings: z.array(
    z.object({
      severity: z.enum(['high', 'medium', 'low']),
      effort: z.enum(['small', 'medium', 'large']),
      area: z.enum(['coupling', 'boundaries', 'reliability', 'scalability', 'data', 'api']),
      problem: z.string(),
      consequence: z.string(),
      suggestion: z.string(),
      /** Every passage was found in its file, and its line was found by code. */
      evidence: z.array(z.object({ file: z.string(), line: z.number(), quote: z.string() })),
    }),
  ),
  /** Proposals for a person to decide. */
  decisions: z.array(
    z.object({
      question: z.string(),
      options: z.array(z.object({ name: z.string(), gains: z.string(), costs: z.string() })),
      recommendation: z.string(),
    }),
  ),
  /** Files that were opened, of all in the repository. The rest was at most searched. */
  opened: z.array(z.string()),
  files: z.number(),
  gaps: z.array(z.string()),
});
export type ArchitectureReport = z.output<typeof architectureReport>;
