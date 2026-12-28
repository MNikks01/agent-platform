import { Readability } from '@mozilla/readability';
import { parseHTML } from 'linkedom';
import { parentPort, workerData } from 'node:worker_threads';
import { pageDates } from './page-dates.ts';

// This project has no browser types, so the few parts used are named here.
interface Dom {
  title: string;
  body: { textContent: string | null } | null;
  querySelectorAll(selector: string): Iterable<{
    remove(): void;
    textContent: string | null;
    getAttribute(name: string): string | null;
  }>;
}
const parse = parseHTML as unknown as (html: string) => { document: Dom };
const Reader = Readability as unknown as new (document: Dom) => {
  parse(): { title: string | null; textContent: string | null } | null;
};

/** Runs in its own thread, started by read-page.ts: a hostile page can only stall or crash this. */
const html = workerData as string;
// The parser does not add the tags that a browser would.
const { document } = parse(
  /<html[\s>]/i.test(html) ? html : `<html><head></head><body>${html}</body></html>`,
);
/** Only what the page says about itself: an article further down the page has dates of its own. */
function linkedData(field: string): string[] {
  const values: string[] = [];
  for (const { textContent } of document.querySelectorAll('script[type="application/ld+json"]')) {
    let data: unknown;
    try {
      data = JSON.parse(textContent ?? '');
    } catch {
      // Broken on many pages. The page may still name its date elsewhere.
      continue;
    }
    type Item = Record<string, unknown> | null;
    const asItems = (value: unknown) => (Array.isArray(value) ? value : [value]) as Item[];
    const items = asItems(data).flatMap((item) =>
      item?.['@graph'] ? asItems(item['@graph']) : [item],
    );
    for (const item of items) {
      const value = item?.[field];
      if (typeof value === 'string') values.push(value);
    }
  }
  return values;
}
const metaTags = (names: string[]) =>
  [
    ...document.querySelectorAll(
      names.map((name) => `meta[property="${name}"],meta[name="${name}"]`).join(),
    ),
  ].map((element) => element.getAttribute('content') ?? '');
const dates = pageDates({
  published: [
    ...linkedData('datePublished'),
    ...metaTags([
      'article:published_time',
      'citation_publication_date',
      'citation_date',
      'dcterms.issued',
      'DC.date.issued',
    ]),
  ],
  modified: [...linkedData('dateModified'), ...metaTags(['article:modified_time'])],
});
for (const element of document.querySelectorAll('script,style,noscript,template')) element.remove();
const title = document.title;
const fallback = document.body?.textContent ?? '';
const article = new Reader(document).parse();
parentPort!.postMessage({
  ...dates,
  title: article?.title || title,
  text: (article?.textContent || fallback)
    .replace(/[^\S\n]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim(),
});
