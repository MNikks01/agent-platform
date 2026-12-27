import { defineTool } from '@platform/agent-runtime';
import { z } from 'zod';

const packageVersion = z.object({
  ecosystem: z.enum(['npm', 'PyPI']),
  name: z.string().max(300),
  version: z.string().max(100),
});
export type PackageVersion = z.output<typeof packageVersion>;
const advisory = z.object({ id: z.string(), summary: z.string(), severity: z.string() });
export type Advisory = z.output<typeof advisory>;

/** Known vulnerabilities of one version of a package. An empty list means that none are known. */
export type Advisories = (
  wanted: PackageVersion,
  options: { signal: AbortSignal },
) => Promise<Advisory[]>;

export const advisoryTool = (advisories: Advisories) =>
  defineTool({
    name: 'packages.check',
    version: '1',
    description: 'Looks a package up in a public list of known vulnerabilities.',
    permission: 'execution:run',
    risk: 'low',
    effect: 'reads',
    input: packageVersion,
    output: z.object({ known: z.array(advisory) }),
    repeatable: true,
    timeoutMs: 20_000,
    maxOutputBytes: 200_000,
    maxPerMinute: 120,
    target: ({ name, version }) => `${name} ${version}`,
    execute: async (wanted, { signal }) => ({ known: await advisories(wanted, { signal }) }),
  });

const ORDER = ['critical', 'high', 'moderate', 'medium', 'low'];
/** Packages made to do harm (MAL-) carry no severity and come first. Other unknown ones come last. */
const rank = ({ id, severity }: Advisory) => {
  const place = ORDER.indexOf(severity);
  return id.startsWith('MAL-') ? -1 : place < 0 ? ORDER.length : place;
};

/** One sentence for the report. The words come from here, except for the title of the worst entry. */
export function describeAdvisories({ name, version }: PackageVersion, known: Advisory[]): string {
  const subject = `${name} ${version}, the lowest version the patch allows,`;
  const [worst] = known.toSorted((a, b) => rank(a) - rank(b));
  if (!worst) return `${subject} has no known vulnerability in osv.dev.`;
  const count =
    known.length === 1 ? '1 known vulnerability' : `${known.length} known vulnerabilities`;
  const title = worst.summary ? `: ${worst.summary.slice(0, 200)}` : '';
  return `${subject} has ${count}. Look at ${worst.id} first (severity ${worst.severity})${title}`;
}
