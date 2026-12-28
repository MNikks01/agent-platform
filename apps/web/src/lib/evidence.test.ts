import type { IncidentEvidence, IncidentReport } from '@platform/contracts';
import { expect, it } from 'vitest';
import { measured, postmortem, sortEvidence } from './evidence.ts';

const item = (more: Partial<IncidentEvidence>): IncidentEvidence => ({
  id: 'e1',
  source: 'metrics',
  kind: 'metric',
  title: 'errors',
  query: 'errors',
  state: 'up',
  at: '2026-01-01T12:20:00.000Z',
  until: null,
  before: 0.05,
  during: 9.1234,
  points: [],
  sample: null,
  ...more,
});
const report: IncidentReport = {
  description: 'Checkout fails',
  window: { from: 'a', to: 'b', baselineFrom: 'c', baselineTo: 'a' },
  outcome: 'likely_cause',
  summary: 'It broke.',
  impact: '',
  causes: [
    {
      statement: 'Release 4.12.0',
      strength: 'strong',
      doubts: [],
      supports: ['e2'],
      contradicts: [],
      recommendation: 'Roll back',
    },
  ],
  evidence: [
    item({}),
    item({
      id: 'e2',
      kind: 'log',
      state: 'new',
      at: '2026-01-01T12:18:00.000Z',
      title: '![x](https://evil.example/a.png) <img src=x>',
      before: 0,
      during: 40,
    }),
    item({ id: 'e3', state: 'normal', at: null }),
    item({ id: 'e4', state: 'gone', at: null }),
  ],
  timeline: [],
  unknowns: [],
  followUps: ['Add a test'],
};

it('orders evidence by time and keeps apart what stayed normal', () => {
  const { changed, normal } = sortEvidence(report.evidence);
  expect(changed.map(({ id }) => id)).toEqual(['e2', 'e1', 'e4']);
  expect(normal.map(({ id }) => id)).toEqual(['e3']);
  expect(measured(report.evidence[0]!)).toBe('Rose from 0.05 to 9.12');
});

it('drafts a postmortem in which log lines cannot become links or pictures', () => {
  const text = postmortem(report);
  expect(text).toContain('## Timeline (UTC)\n\n- 2026-01-01T12:18:00.000Z: ');
  expect(text).toContain('### Release 4.12.0\n\nWell supported, but not confirmed.');
  expect(text).toContain('To be completed.');
  expect(text).not.toMatch(/(?<!\\)[![<]/);
  expect(text).not.toContain('https://');
});
