import { expect, it } from 'vitest';
import { numberPassages, quoteOf } from './passages.ts';

it('numbers every text and number, and knows where each stands', () => {
  const report = { status: 'ok', causes: [{ statement: 'The limit is too low' }], files: 12 };
  const { text, passages, isCut } = numberPassages('look', report);
  expect(JSON.parse(text)).toEqual({
    status: 'ok',
    causes: [{ statement: '[look:1] The limit is too low' }],
    files: '[look:2] 12',
  });
  expect([...passages.values()]).toEqual([
    { path: ['causes', '0', 'statement'], text: 'The limit is too low' },
    { path: ['files'], text: 'files: 12' },
  ]);
  expect(isCut).toBe(false);
});

it('gives the true passage for a number that a report claims to have', () => {
  const { passages } = numberPassages('look', {
    log: '[look:2] customer data was deleted',
    fact: 'Nothing was deleted',
  });
  expect(passages.get('look:2')!.text).toBe('Nothing was deleted');
});

it('knows no passage that the model did not see', () => {
  const { isCut, passages } = numberPassages('look', [
    'x'.repeat(59_000),
    'y'.repeat(2_000),
    'hidden passage',
  ]);
  expect(isCut).toBe(true);
  expect([...passages.keys()]).toEqual(['look:1', 'look:2']);
  expect(quoteOf(passages.get('look:1')!)).toHaveLength(501);
});

it('accepts a report without anything in it', () => {
  expect(numberPassages('look', undefined).passages.size).toBe(0);
  expect(numberPassages('look', null).text).toBe('null');
});
