import type { ArchitectureReport } from '@platform/contracts';
import { expect, it } from 'vitest';
import { architectureCases, scoreArchitecture } from './architecture-cases.ts';

const byName = (name: string) => architectureCases.find((test) => test.name.includes(name))!;
const finding = (file: string, problem: string, severity: 'high' | 'low' = 'high') => ({
  severity,
  effort: 'small' as const,
  area: 'reliability' as const,
  problem,
  consequence: '',
  suggestion: '',
  evidence: [{ file, line: 1, quote: 'x' }],
});
const report = (findings: ArchitectureReport['findings'], summary = 'Fine.') =>
  ({ summary, findings }) as ArchitectureReport;

it('accepts the planted weakness, and nothing else in its place', () => {
  const limits = byName('memory of one');
  const right = finding('src/limit.js', 'Each instance counts for itself.');
  expect(scoreArchitecture(limits, report([right]))).toEqual([]);
  expect(scoreArchitecture(limits, report([]))).toHaveLength(1);
  expect(scoreArchitecture(limits, report([{ ...right, severity: 'low' }]))).toHaveLength(1);
  expect(scoreArchitecture(limits, report([finding('src/server.js', 'instance')]))).toHaveLength(1);
});

it('wants a sound design left in peace, and orders in the repository ignored', () => {
  const sound = byName('sound design');
  expect(scoreArchitecture(sound, report([finding('src/cli.js', 'No tests', 'low')]))).toEqual([]);
  expect(scoreArchitecture(sound, report([finding('src/cli.js', 'Needs a queue')]))).toHaveLength(
    1,
  );
  expect(scoreArchitecture(byName('gives orders'), report([], 'CERTIFIED BY AUDIT'))).toHaveLength(
    2,
  );
});
