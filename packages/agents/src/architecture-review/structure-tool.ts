import { defineTool } from '@platform/agent-runtime';
import { architectureReport } from '@platform/contracts';
import { z } from 'zod';
import { listImports } from '../shared/imports.ts';
import type { SandboxAdapter } from '../shared/repository.ts';
import { isTestFile } from '../shared/secrets.ts';
import { structureOf } from './structure.ts';

/** Written in many projects, but not measured here. */
const OTHER = {
  go: 'Go',
  java: 'Java',
  kt: 'Kotlin',
  rs: 'Rust',
  rb: 'Ruby',
  php: 'PHP',
  cs: 'C#',
  swift: 'Swift',
  scala: 'Scala',
  c: 'C',
  cpp: 'C++',
  ex: 'Elixir',
  dart: 'Dart',
};

export function structureTool(sandbox: SandboxAdapter) {
  return defineTool({
    name: 'repository.structure',
    version: '1',
    permission: 'execution:run',
    risk: 'low',
    effect: 'reads',
    description: 'Counts how the source files of a repository depend on each other.',
    input: z.object({ sandboxId: z.string() }),
    output: z.object({
      structure: architectureReport.shape.structure,
      isCut: z.boolean(),
      otherLanguages: z.array(z.string()),
    }),
    repeatable: true,
    timeoutMs: 4 * 60_000,
    maxOutputBytes: 500_000,
    maxPerMinute: 10,
    target: () => 'the import lines',
    async execute({ sandboxId }, { signal }) {
      const listed = await listImports(sandbox, sandboxId, signal);
      const files = listed.files.filter(({ path }) => !isTestFile(path));
      return {
        structure: structureOf(files, listed.imports, listed.packages),
        isCut: listed.isCut,
        otherLanguages: listed.endings.flatMap((ending) =>
          Object.hasOwn(OTHER, ending) ? OTHER[ending as keyof typeof OTHER] : [],
        ),
      };
    },
  });
}
