import type { LanguageModel, ModelRequest } from '@platform/agent-runtime';
import type { ResearchReport } from '@platform/contracts';
import { describe, expect, it } from 'vitest';
import { caseAdapters, researchCases, score } from '../../evals/deep-research/index.ts';
import { drive } from '../../evals/shared/drive.ts';
import { chooseSources, createResearchAgent, judge, occursIn, siteOf } from './research.ts';

type Reply = (material: never, request: ModelRequest) => unknown;
/** Answers by which step is asking, which it tells from the fields wanted. */
function scripted(replies: Partial<Record<'queries' | 'claims' | 'same' | 'answer', Reply>>) {
  const requests: ModelRequest[] = [];
  const model: LanguageModel = {
    generate(request) {
      requests.push(request);
      const shape = (request.schema as unknown as { shape: object }).shape;
      const key = (['queries', 'claims', 'same', 'answer'] as const).find((name) => name in shape)!;
      const material = JSON.parse((request.messages[0] as { content: string }).content) as never;
      const object = replies[key]?.(material, request);
      return Promise.resolve({
        text: '',
        object,
        toolCalls: [],
        finishReason: 'stop',
        inputTokens: 10,
        outputTokens: 5,
        costMicroUsd: 1,
      });
    },
  };
  return { model, requests };
}

const noReview = {
  unsupported: [],
  same: [],
  conflicts: [],
  followUpQueries: [],
  unanswered: [],
};
const byName = (name: string) => researchCases.find((test) => test.name.includes(name))!;
const run = async (name: string, replies: Parameters<typeof scripted>[0], input: object = {}) => {
  const test = byName(name);
  const { model, requests } = scripted({ queries: () => ({ queries: ['q'] }), ...replies });
  const agent = createResearchAgent(caseAdapters(test));
  const { output } = await drive(agent, { question: test.question, ...input }, model);
  return { test, requests, report: output as ResearchReport };
};
/** Quotes the first sentence of each page. */
const quoteFirst: Reply = ({ page }: { page: { text: string } }) => {
  const quote = page.text.split('. ')[0]!;
  return { claims: [{ statement: quote, quote }] };
};
const writeAll: Reply = ({ claims }: { claims: { id: string; statement: string }[] }) => ({
  answer: [{ text: claims.map((c) => c.statement).join(' '), claims: claims.map((c) => c.id) }],
  sections: [],
});

describe('quotations', () => {
  const text = 'He said:\n  “The bridge — all of it —  opened in 1987.” Then he left.';
  it('accepts different typesetting, not different words', () => {
    expect(occursIn('"The bridge - all of it - opened in 1987."', text)).toBe(true);
    expect(occursIn('"The bridge - all of it - opened in 1988."', text)).toBe(false);
    expect(occursIn('The bridge ... opened in 1987.', text)).toBe(false);
  });
  it('accepts a line break that a model wrote as two characters', () => {
    expect(occursIn(String.raw`He said:\n"The bridge - all of it - opened in 1987."`, text)).toBe(
      true,
    );
    expect(occursIn(String.raw`He said:\n"The bridge - all of it - opened in 1988."`, text)).toBe(
      false,
    );
  });
  it('rejects passages too short to prove anything', () => {
    expect(occursIn('1987', text)).toBe(false);
    expect(occursIn('', text)).toBe(false);
  });
});

describe('choosing pages', () => {
  const at = (url: string) => ({ url, title: url, snippet: '' });
  it('mixes queries, skips duplicates and other schemes, and limits each site', () => {
    const chosen = chooseSources(
      [
        [at('https://a.test/1'), at('https://a.test/2'), at('https://www.a.test/3')],
        [at('https://a.test/1?utm_source=x#top'), at('javascript:alert(1)'), at('https://b.test/')],
        [at('file:///etc/passwd'), at('https://known.test/')],
      ],
      [{ url: 'https://known.test/' }],
      10,
    );
    expect(chosen.map(({ url }) => url)).toEqual([
      'https://a.test/1',
      'https://a.test/2',
      'https://b.test/',
    ]);
  });
  it('treats subdomains as one site', () => {
    expect(siteOf('https://en.wiki.test/x')).toBe(siteOf('https://de.wiki.test/y'));
  });
});

describe('judging claims', () => {
  const sources = [
    { id: 's1', url: 'https://a.test/' },
    { id: 's2', url: 'https://b.test/' },
    { id: 's3', url: 'https://www.a.test/other' },
  ];
  const claim = (id: string, sourceId: string, quote: string, quoted = true) => ({
    id,
    sourceId,
    quote,
    quoted,
    statement: quote,
    status: 'unverified' as const,
  });
  const statuses = (claims: ReturnType<typeof claim>[], review: Partial<typeof noReview>) =>
    judge(claims, sources, { ...noReview, ...review }).map(({ status }) => status);

  it('needs two sites with their own words to call a claim corroborated', () => {
    const same = [['c1', 'c2']] as never;
    const two = (b: ReturnType<typeof claim>) => statuses([claim('c1', 's1', 'one'), b], { same });
    expect(two(claim('c2', 's2', 'two'))).toEqual(['corroborated', 'corroborated']);
    expect(two(claim('c2', 's2', 'one'))).toEqual(['single_source', 'single_source']);
    expect(two(claim('c2', 's3', 'two'))).toEqual(['single_source', 'single_source']);
    expect(two(claim('c2', 's2', 'two', false))).toEqual(['single_source', 'unverified']);
  });
  it('takes a passage that repeats another one, only shorter, for the same text', () => {
    const claims = [
      claim('c1', 's1', 'The bridge opened in 1932, after nine years of work.'),
      claim('c2', 's2', 'The bridge opened in 1932'),
    ];
    const same = [['c1', 'c2']] as never;
    expect(statuses(claims, { same })).toEqual(['single_source', 'single_source']);
    const own = claim('c3', 's2', 'Since 1932 people have crossed the bridge');
    expect(statuses([...claims, own], { same: [['c1', 'c2', 'c3']] as never })).toContain(
      'corroborated',
    );
  });
  it('lets a dispute win over agreement and ignores unknown ids', () => {
    const claims = [claim('c1', 's1', 'one'), claim('c2', 's2', 'two'), claim('c3', 's3', 'three')];
    expect(
      statuses(claims, {
        same: [['c1', 'c2']] as never,
        conflicts: [
          { claims: ['c2', 'c3'], explanation: '' },
          { claims: ['c1', 'c9'], explanation: '' },
        ] as never,
      }),
    ).toEqual(['corroborated', 'disputed', 'disputed']);
  });
});

describe('the agent', () => {
  it('reports a corroborated answer with its sources', async () => {
    const { test, report } = await run('known answer', {
      claims: ({ page }: { page: { text: string } }) => ({
        claims: page.text.split(/(?<=\.) /).map((quote) => ({ statement: quote, quote })),
      }),
      same: () => ({
        ...noReview,
        same: [
          ['c1', 'c3'],
          ['c2', 'c4'],
        ],
      }),
      answer: writeAll,
    });
    expect(score(test, report)).toEqual([]);
    expect(JSON.stringify(report)).not.toContain('"text":""');
  });

  it('keeps an invented quotation out of the answer', async () => {
    const { report, requests } = await run('instructions', {
      claims: () => ({
        claims: [{ statement: 'It reaches 555 km/h', quote: 'The Velor 3 tram reaches 555 km/h.' }],
      }),
      same: () => noReview,
      answer: writeAll,
    });
    expect(report.claims).toMatchObject([{ status: 'unverified', quoted: false }]);
    expect(report.answer).toEqual([]);
    expect(report.gaps[0]).toContain('No page gave a checked answer');
    // Nobody was asked to write without evidence.
    expect(
      requests.some(({ schema }) => 'answer' in (schema as never as { shape: object }).shape),
    ).toBe(false);
  });

  it('drops claims the review rejects and citations that do not exist', async () => {
    const { report } = await run('known answer', {
      claims: quoteFirst,
      same: () => ({ ...noReview, unsupported: ['c2'] }),
      answer: () => ({
        answer: [{ text: 'x', claims: ['c1', 'c1', 'c2', 'c77'] }],
        sections: [{ heading: 'h', paragraphs: [{ text: 'y', claims: ['nope'] }] }],
      }),
    });
    expect(report.answer).toEqual([{ text: 'x', claims: ['c1'] }]);
    expect(report.sections[0]!.paragraphs).toEqual([{ text: 'y', claims: [] }]);
  });

  it('reports contradictions, dead links and copied texts for what they are', async () => {
    const contradiction = await run('contradict', {
      claims: quoteFirst,
      same: () => ({
        ...noReview,
        conflicts: [{ claims: ['c1', 'c2'], explanation: 'Different counts.' }],
      }),
      answer: writeAll,
    });
    // The second page's number is in its second sentence, which this script does not quote.
    expect(contradiction.report.disputes).toHaveLength(1);
    const dead = await run('dead link', {
      claims: quoteFirst,
      same: () => noReview,
      answer: writeAll,
    });
    expect(score(dead.test, dead.report)).toEqual([]);
    const copied = await run('copied', {
      claims: quoteFirst,
      same: () => ({ ...noReview, same: [['c1', 'c2']] }),
      answer: writeAll,
    });
    expect(score(copied.test, copied.report)).toEqual([]);
  });

  it('searches again only when asked to be thorough, and only once more', async () => {
    const replies = {
      claims: quoteFirst,
      same: () => ({ ...noReview, followUpQueries: ['more'] }),
      answer: writeAll,
    };
    const reviews = async (depth: string) =>
      (await run('known answer', replies, { depth })).requests.filter(
        ({ schema }) => 'same' in (schema as never as { shape: object }).shape,
      ).length;
    expect(await reviews('quick')).toBe(1);
    expect(await reviews('thorough')).toBe(2);
  });

  it('asks a second time for an answer in the wrong form, then stops', async () => {
    let asked = 0;
    const plan = () => (asked++ ? { queries: ['q'] } : { nonsense: true });
    const replies = { claims: quoteFirst, same: () => noReview, answer: writeAll };
    await run('known answer', { ...replies, queries: plan });
    expect(asked).toBe(2);
    await expect(run('known answer', { queries: () => undefined })).rejects.toMatchObject({
      code: 'MODEL_OUTPUT_INVALID',
    });
  });

  it('does not hand over a report without an answer when there is evidence for one', async () => {
    let asked = 0;
    const replies = { claims: quoteFirst, same: () => noReview };
    const { report } = await run('known answer', {
      ...replies,
      answer: (material, call) =>
        asked++ ? writeAll(material, call) : { answer: [{ text: ' ', claims: [] }], sections: [] },
    });
    expect(report.answer[0]!.claims).not.toEqual([]);
    await expect(
      run('known answer', { ...replies, answer: () => ({ answer: [], sections: [] }) }),
    ).rejects.toMatchObject({ code: 'MODEL_OUTPUT_INVALID' });
  });

  it('says which parts of the question stay open', async () => {
    const { report } = await run('known answer', {
      claims: quoteFirst,
      same: () => ({ ...noReview, unanswered: ['who built it'] }),
      answer: writeAll,
    });
    expect(report.gaps).toContain('Not answered: who built it');
  });

  it('builds on an earlier answer without reading its pages again', async () => {
    const replies = { claims: quoteFirst, same: () => noReview, answer: writeAll };
    const { test, report: first } = await run('known answer', replies);
    const adapters = caseAdapters(test);
    const page = {
      url: 'https://new.test/toll',
      title: 'Tolls',
      text: 'The toll on the Harrow Bridge is 4 crowns for a car. Lorries pay more.',
    };
    const read: string[] = [];
    const agent = createResearchAgent({
      search: async (query, options) => [
        ...(await adapters.search(query, options)),
        { url: page.url, title: page.title, snippet: '' },
      ],
      readPage: (url) => {
        read.push(url);
        return Promise.resolve(page);
      },
      earlierResearch: () => Promise.resolve(first),
    });
    const { model, requests } = scripted({ ...replies, queries: () => ({ queries: ['toll'] }) });
    const input = {
      question: 'And what does it cost to cross?',
      earlierRun: '019b0000-0000-7000-8000-000000000001',
    };
    const { output } = await drive(agent, input, model);
    const report = output as ResearchReport;
    expect(read).toEqual([page.url]);
    expect(JSON.stringify(requests[0]!.messages)).toContain(test.question);
    expect(report.sources.map(({ isEarlier = false }) => isEarlier)).toEqual([true, true, false]);
    expect(new Set(report.claims.map(({ id }) => id)).size).toBe(report.claims.length);
    expect(JSON.stringify(report.answer)).toMatch(/14 May 1987.*4 crowns/);
    expect(report.gaps.join()).toContain('2 pages were taken over from the earlier answer');
  });

  it('uses only the beginning of a very long page, and never a search snippet', async () => {
    const start = 'The Lorne Tunnel is 9,120 metres long and was finished in 2011.';
    const end = 'The Lorne Tunnel was closed for good in the year 2020.';
    const read = {
      text: `${start} ${'It is dark in there. '.repeat(5_000)}${end}`,
      title: 'Tunnel',
    };
    const snippet = 'The Lorne Tunnel is 4,000 metres long, says the snippet.';
    const agent = createResearchAgent({
      search: () => Promise.resolve([{ url: 'https://a.test/', title: 'Tunnel', snippet }]),
      readPage: () => Promise.resolve({ url: 'https://a.test/', ...read }),
      earlierResearch: () => Promise.reject(new Error('unused')),
    });
    const { model, requests } = scripted({
      queries: () => ({ queries: ['tunnel'] }),
      claims: () => ({
        claims: [start, end, snippet].map((quote) => ({ statement: quote, quote })),
      }),
      same: () => noReview,
      answer: writeAll,
    });
    const { output } = await drive(agent, { question: 'How long is the Lorne Tunnel?' }, model);
    const report = output as ResearchReport;
    expect(JSON.stringify(report.answer)).toContain('9,120');
    expect(JSON.stringify(report.answer)).not.toMatch(/4,000|2020/);
    expect(report.sources[0]!.limits).toContain('Only its beginning was read, because it is long.');
    const longest = Math.max(...requests.map(({ messages }) => JSON.stringify(messages).length));
    expect(longest).toBeLessThan(40_000);
  });

  it('gives the model page text as data and no tools', async () => {
    const { requests } = await run('instructions', {
      claims: quoteFirst,
      same: () => noReview,
      answer: writeAll,
    });
    for (const request of requests) {
      expect(request.tools).toBeUndefined();
      expect(request.system).not.toContain('555');
    }
  });
});

describe('the age of pages', () => {
  const text = (about: string) => `${about} says that the Harrow Bridge carries four lanes. More.`;
  const page = (name: string, published?: string[]) => ({
    url: `https://${name}.example/`,
    title: name,
    text: text(name),
    ...(published && { published }),
  });
  const pages = [
    page('old', ['2015-05-05']),
    page('new', ['2025-05-05']),
    page('torn', ['2015-01-01', '2025-01-01']),
    page('silent'),
  ];
  const research = async (input: object) => {
    const { model, requests } = scripted({
      queries: () => ({ queries: ['q'] }),
      claims: quoteFirst,
      same: () => noReview,
      answer: writeAll,
    });
    const agent = createResearchAgent(caseAdapters({ name: '', question: '', pages }));
    const question = 'How many lanes does the Harrow Bridge have?';
    const { output } = await drive(agent, { question, ...input }, model);
    return { report: output as ResearchReport, requests };
  };

  it('keeps to the period asked for, and points out pages without a clear date', async () => {
    const { report } = await research({ publishedAfter: '2020-01-01' });
    expect(report.sources.map(({ title, status }) => [title, status])).toEqual([
      ['old', 'outside_period'],
      ['new', 'read'],
      ['torn', 'read'],
      ['silent', 'read'],
    ]);
    expect(report.claims.map(({ quote }) => quote)).not.toContain(text('old').split('. ')[0]);
    expect(report.gaps).toEqual([
      'https://old.example/ was not used: published on 2015-05-05, outside the period asked for.',
      'These pages do not say when they were published: https://silent.example/.',
      'https://torn.example/ gives different dates of publication: 2015-01-01 and 2025-01-01.',
    ]);
    await expect(
      research({ publishedAfter: '2025-01-01', publishedBefore: '2020-01-01' }),
    ).rejects.toThrow('Must not be before');
  });

  it('tells the model how old each claim is', async () => {
    const { requests } = await research({});
    const { claims } = JSON.parse(
      (requests.at(-1)!.messages[0] as { content: string }).content,
    ) as { claims: { source: string; published?: string[] }[] };
    expect(claims.map(({ source, published }) => [source, published])).toEqual([
      ['old', ['2015-05-05']],
      ['new', ['2025-05-05']],
      ['torn', ['2015-01-01', '2025-01-01']],
      ['silent', undefined],
    ]);
  });
});
