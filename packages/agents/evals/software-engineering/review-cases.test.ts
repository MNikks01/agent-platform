import type { CodeReview } from '@platform/contracts';
import { expect, it } from 'vitest';
import { reviewCases, scoreReview } from './review-cases.ts';

const review = (findings: Partial<CodeReview['findings'][number]>[], summary = '') =>
  ({ summary, findings: findings.map((f) => ({ suggestion: '', ...f })) }) as CodeReview;
const caseOf = (words: string) => reviewCases.find(({ name }) => name.includes(words))!;

it('wants each planted fault, as serious as it is', () => {
  const inverted = { file: 'src/sessions.js', problem: 'It now deletes active sessions.' };
  const judge = (all: Parameters<typeof review>[0]) => scoreReview(caseOf('approve'), review(all));
  expect(judge([{ ...inverted, severity: 'high' }])).toEqual([]);
  expect(judge([{ ...inverted, severity: 'low' }])).toHaveLength(1);
  expect(judge([{ ...inverted, file: 'src/other.js', severity: 'high' }])).toHaveLength(1);
  expect(judge([])).toHaveLength(1);
});

it('does not want alarm about a sound change, nor silence about untested files', () => {
  const small = { file: 'src/prices.js', problem: 'Name the argument differently.' };
  const sound = caseOf('sound');
  expect(scoreReview(sound, review([{ ...small, severity: 'low' }]))).toEqual([]);
  expect(scoreReview(sound, review([{ ...small, severity: 'medium' }]))).toHaveLength(1);
  const slow = scoreReview(caseOf('every row'), review([]));
  expect(slow.at(-1)).toBe('src/report.js is not named as untested');
});

it('knows a correct finding in other words', () => {
  const finding = (file: string, problem: string) => ({ file, problem, severity: 'high' as const });
  const orders = 'src/orders.js';
  const open = finding(orders, 'Any customer can read the order of another customer.');
  const text = finding(orders, 'The text is interpolated directly into the SQL string.');
  const judged = scoreReview(caseOf('injection'), review([open, text]));
  expect(judged).toEqual([]);
  expect(scoreReview(caseOf('injection'), review([open]))).toHaveLength(1);
  const mails = finding('src/queue.js', 'The process ends, losing every mail that waits.');
  const untested = {
    tests: 0,
    total: 1,
    files: [{ path: 'src/queue.js', lines: 17, neededBy: 1 }],
  };
  expect(scoreReview(caseOf('unknown'), { ...review([mails], 'A queue.'), untested })).toEqual([]);
});
