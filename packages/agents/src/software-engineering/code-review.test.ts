import { expect, it } from 'vitest';
import { settle } from './code-review.ts';

it('keeps only findings that were found, the worst first', () => {
  const finding = {
    category: 'bug' as const,
    file: 'a.js',
    quote: 'x\ny',
    problem: '',
    suggestion: '',
  };
  const proposed = [
    { ...finding, severity: 'low' as const },
    { ...finding, severity: 'high' as const },
    { ...finding, severity: 'high' as const },
  ];
  const { findings, gaps } = settle(proposed, [10, 1, null], { 'a.js': [11] });
  expect(findings.map(({ severity, line, inChange }) => [severity, line, inChange])).toEqual([
    ['high', 1, false],
    ['low', 10, true],
  ]);
  expect(gaps).toEqual(['1 of 3 findings quoted code that is not in the file, and were left out.']);
  expect(settle(proposed, [1, 2, 3], null).findings[0]!.inChange).toBeNull();
});
