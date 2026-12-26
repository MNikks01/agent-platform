import { Readability } from '@mozilla/readability';
import { parseHTML } from 'linkedom';
import { parentPort, workerData } from 'node:worker_threads';

// This project has no browser types, so the few parts used are named here.
interface Dom {
  title: string;
  body: { textContent: string | null } | null;
  querySelectorAll(selector: string): Iterable<{ remove(): void }>;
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
for (const element of document.querySelectorAll('script,style,noscript,template')) element.remove();
const title = document.title;
const fallback = document.body?.textContent ?? '';
const article = new Reader(document).parse();
parentPort!.postMessage({
  title: article?.title || title,
  text: (article?.textContent || fallback)
    .replace(/[^\S\n]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim(),
});
