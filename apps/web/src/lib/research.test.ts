import type { ResearchReport } from '@platform/contracts';
import { expect, it } from 'vitest';
import { researchMarkdown } from './research.ts';

const claim = { quoted: true, status: 'corroborated' as const, statement: 'It opened in 1987' };
const report: ResearchReport = {
  question: 'When did it open?',
  answer: [
    { text: 'In 1987.', claims: ['c1', 'c2'] },
    { text: 'It may be green.', claims: [] },
  ],
  sections: [],
  claims: [
    { ...claim, id: 'c0', sourceId: 's1', quote: 'dropped', status: 'unverified' },
    {
      ...claim,
      id: 'c1',
      sourceId: 's1',
      quote: 'opened in 1987 ![x](https://evil.example/a.png)',
    },
    { ...claim, id: 'c2', sourceId: 's2', quote: 'since 1987' },
  ],
  disputes: [],
  sources: [
    {
      id: 's1',
      url: 'https://roads.example/a b',
      title: 'Roads',
      status: 'read',
      published: ['2025-05-05'],
    },
    { id: 's2', url: 'javascript:alert(1)', title: 'Hostile', status: 'read', published: [] },
  ],
  gaps: ['Its cost.'],
};

it('keeps every citation, its passage and its page', () => {
  const text = researchMarkdown(report);
  expect(text).toContain('# When did it open?');
  expect(text).toContain('In 1987. [1][2]');
  expect(text).toContain('It may be green. (no source given)');
  expect(text).toContain('From Roads <https://roads.example/a%20b>. Published on 2025-05-05.');
  expect(text).toContain('From Hostile. Does not say when it was published.');
  expect(text).toContain('- Its cost.');
  expect(text).not.toContain('dropped');
  // Text from a page must not become a picture or a link in someone's document.
  expect(text).not.toMatch(/!\[x\]|javascript:/);
});
