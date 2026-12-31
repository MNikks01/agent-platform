import { describe, expect, it } from 'vitest';
import { cautionsOf, gradeOf } from './grades.ts';
import { numberPassages } from './passages.ts';

/** The passage that holds these words, as the model would name it. */
const passageWith = (report: unknown, words: string) =>
  [...numberPassages('x', report).passages.values()].find(({ text }) => text.includes(words))!;

const incident = {
  summary: 'A memory limit may be the cause.',
  causes: [
    { statement: 'The memory limit is too low', strength: 'weak' },
    { statement: 'The new version leaks memory', strength: 'strong' },
  ],
  evidence: [{ title: 'Memory rose to 1 GB' }],
};
const research = {
  answer: [
    { text: 'It is fast and safe.', claims: ['c1', 'c2'] },
    { text: 'It is fast for sure.', claims: ['c1'] },
    { text: 'It is pretty, too.', claims: [] },
  ],
  claims: [
    { id: 'c1', statement: 'fastpdf is fast', quoted: true, status: 'corroborated' },
    { id: 'c2', statement: 'fastpdf is safe', quoted: true, status: 'disputed' },
    { id: 'c3', statement: 'fastpdf is new', quoted: false, status: 'corroborated' },
  ],
};
const cluster = {
  summary: 'Pods were ended.',
  cluster: { problems: [{ facts: ['ended for memory'], likelyCause: 'A leak in the cache' }] },
};

describe('the grade of a passage', () => {
  it.each([
    ['incident-response', incident, 'memory limit is too low', 'unverified'],
    ['incident-response', incident, 'new version leaks memory', 'probable'],
    ['incident-response', incident, 'Memory rose to 1 GB', 'verified'],
    ['incident-response', incident, 'memory limit may be the cause', 'unverified'],
    ['deep-research', research, 'fastpdf is fast', 'verified'],
    ['deep-research', research, 'fastpdf is safe', 'conflicting'],
    ['deep-research', research, 'fastpdf is new', 'unverified'],
    ['deep-research', research, 'It is fast and safe', 'conflicting'],
    ['deep-research', research, 'It is fast for sure', 'verified'],
    ['deep-research', research, 'It is pretty, too', 'unverified'],
    ['devops', cluster, 'ended for memory', 'verified'],
    ['devops', cluster, 'A leak in the cache', 'unverified'],
    ['devops', cluster, 'Pods were ended', 'unverified'],
    [
      'software-engineering',
      { findings: [{ problem: 'It never stops' }] },
      'never stops',
      'probable',
    ],
    ['architecture-review', { structure: { files: 12_345_678 } }, '12345678', 'verified'],
    ['an-unknown-agent', { evidence: ['anything at all'] }, 'anything at all', 'unverified'],
    ['devops', 'only one text', 'only one text', 'unverified'],
  ])('%s: %#', (agentId, report, quote, grade) => {
    expect(gradeOf(agentId, report, passageWith(report, quote))).toBe(grade);
  });

  it('is the most careful one where the passage stands twice', () => {
    const report = { ...incident, evidence: [{ title: 'The memory limit is too low' }] };
    const passage = { path: ['evidence', '0', 'title'], text: 'The memory limit is too low' };
    expect(gradeOf('incident-response', report, passage)).toBe('unverified');
  });
});

it('repeats what a report itself calls a guess or disputed', () => {
  expect(
    cautionsOf([
      { agentName: 'Incident Response', report: incident },
      { agentName: 'Deep Research', report: research },
      { agentName: 'DevOps', report: null },
    ]),
  ).toEqual([
    'Incident Response calls this a weak guess: The memory limit is too low',
    'Deep Research found sources against this: fastpdf is safe',
  ]);
});
