import type { ResearchReport } from '@platform/contracts';
import { list, plain } from '../../lib/markdown.ts';

type Claim = ResearchReport['claims'][number];
type Source = ResearchReport['sources'][number];

export const CLAIM_STATUS: Record<Claim['status'], string> = {
  corroborated: 'Two or more sites agree',
  single_source: 'One site says so',
  disputed: 'Sources disagree',
  unverified: 'Not used: failed the check',
};

/** Addresses come from the web. Only http and https become links. */
export function webAddress(url: string): URL | null {
  const { protocol, href } = new URL(url, 'about:blank');
  return protocol === 'https:' || protocol === 'http:' ? new URL(href) : null;
}

/** What is known about the age of a page. Reports from before dates were read say nothing. */
export function ageOf({ published, modified }: Source): string {
  if (!published) return '';
  const dates =
    published.length > 1
      ? `Gives different dates of publication: ${published.join(' and ')}`
      : published.length
        ? `Published on ${published[0]!}`
        : 'Does not say when it was published';
  return `${dates}${modified ? `, changed on ${modified}` : ''}.`;
}

/** Claims that hold, with the number that the text refers to them by. */
export function numbered({ claims }: ResearchReport) {
  const used = claims.filter(({ status }) => status !== 'unverified');
  return { used, numbers: new Map(used.map(({ id }, index) => [id, index + 1])) };
}

/** The report as Markdown. Each number leads to its quotation and page in the list at the end. */
export function researchMarkdown(report: ResearchReport): string {
  const { used, numbers } = numbered(report);
  const sources = new Map(report.sources.map((source) => [source.id, source]));
  const paragraph = ({ text, claims }: ResearchReport['answer'][number]) => {
    const marks = claims.flatMap((id) => (numbers.has(id) ? [`[${numbers.get(id)}]`] : []));
    return `${plain(text)} ${marks.join('') || '(no source given)'}`;
  };
  const evidence = used.map((claim, index) => {
    const source = sources.get(claim.sourceId);
    const address = source && webAddress(source.url);
    return [
      `${index + 1}. ${plain(claim.statement)}`,
      `   > ${plain(claim.quote)}`,
      `   ${CLAIM_STATUS[claim.status]}.${source ? ` From ${plain(source.title)}${address ? ` <${address.href}>` : ''}. ${[ageOf(source), ...(source.limits ?? [])].join(' ')}` : ''}`,
    ].join('\n\n');
  });
  const sections: [string, string][] = [
    ...report.sections.map(({ heading, paragraphs }): [string, string] => [
      plain(heading),
      paragraphs.map(paragraph).join('\n\n'),
    ]),
    [
      'Where sources disagree',
      report.disputes
        .map(({ explanation, claims }) => paragraph({ text: explanation, claims }))
        .join('\n\n'),
    ],
    ['Evidence', evidence.join('\n\n')],
    ['What this report could not cover', list(report.gaps.map(plain))],
  ];
  return [
    `# ${plain(report.question)}`,
    'Written by an AI agent. Every quotation was found in its page by code. Whether it supports the statement is the judgement of a model, so check what matters.',
    report.answer.map(paragraph).join('\n\n') || 'No checked answer was found.',
    ...sections.filter(([, text]) => text).map(([title, text]) => `## ${title}\n\n${text}`),
    '',
  ].join('\n\n');
}
