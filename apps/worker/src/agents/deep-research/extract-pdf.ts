import { buffer } from 'node:stream/consumers';

/**
 * Turns a PDF on standard input into JSON on standard output. PDF.js has had holes that let a PDF run
 * code, so read-pdf.ts starts this as a process of its own that can reach nothing worth stealing.
 */
const [library, maxPages, maxChars] = process.argv.slice(2);

// The few parts used. The library comes as an address, because this process may not search for it.
interface Library {
  getDocument(options: { data: Uint8Array; verbosity: 0; useWasm: false }): {
    promise: Promise<{
      numPages: number;
      getMetadata(): Promise<{ info: { Title?: unknown } }>;
      getPage(number: number): Promise<{
        getTextContent(): Promise<{ items: { str?: string; hasEOL?: boolean }[] }>;
        cleanup(): void;
      }>;
    }>;
  };
}
const pdfjs = (await import(library!)) as Library;
const data = new Uint8Array(await buffer(process.stdin));
const document = await pdfjs.getDocument({ data, verbosity: 0, useWasm: false }).promise;
const { info } = await document.getMetadata();
let text = '';
for (let page = 1; page <= Math.min(document.numPages, Number(maxPages)); page++) {
  const content = await document.getPage(page);
  const { items } = await content.getTextContent();
  text += items.map(({ str = '', hasEOL }) => str + (hasEOL ? '\n' : '')).join('') + '\n\n';
  content.cleanup();
  if (text.length > Number(maxChars)) break;
}
process.stdout.write(
  JSON.stringify({ title: typeof info.Title === 'string' ? info.Title : '', text }),
);
