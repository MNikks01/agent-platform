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
    { ...finding, severity: 'high' as const, problem: 'It loses mails.' },
  ];
  const { findings, gaps } = settle(proposed, [10, 1, null], { 'a.js': [11] });
  expect(findings.map(({ severity, line, inChange }) => [severity, line, inChange])).toEqual([
    ['high', 1, false],
    ['low', 10, true],
  ]);
  expect(gaps).toEqual([
    'Not confirmed, because the code quoted for it is not in a.js (high): It loses mails.',
  ]);
  expect(settle(proposed, [1, 2, 3], null).findings[0]!.inChange).toBeNull();
});
