import { ToolError } from '@platform/agent-runtime';
import type { Page, ResearchAdapters } from '@platform/agents/deep-research';
import { Worker } from 'node:worker_threads';
import { fetchPublic, type FetchPublicOptions } from './fetch-public.ts';
import { readPdf } from './read-pdf.ts';

// A large page needs 0.4 seconds of a fast processor. The free host gives a tenth of a slow one to up
// to four pages at once, where 10 seconds were too few for every third page.
const EXTRACT_TIMEOUT_MS = 60_000;

export function createPageReader({
  extractTimeoutMs = EXTRACT_TIMEOUT_MS,
  ...options
}: Pick<FetchPublicOptions, 'isAllowed'> & {
  extractTimeoutMs?: number;
} = {}): ResearchAdapters['readPage'] {
  return async (address, { signal }) => {
    const { url, contentType, body } = await fetchPublic(address, { ...options, signal });
    const [type = '', ...parameters] = contentType.toLowerCase().split(';');
    const charset = /charset="?([\w-]+)/.exec(parameters.join(';'))?.[1] ?? 'utf-8';
    const kind = type.trim();
    if (kind === 'application/pdf') {
      const page = await readPdf(body, signal);
      if (page.text) return { url, ...page };
      throw new ToolError('PAGE_EMPTY', 'the PDF holds no text, perhaps only scanned pictures');
    }
    const raw = decode(body, charset);
    if (kind === 'text/plain') return { url, title: '', text: raw };
    if (kind !== 'text/html' && kind !== 'application/xhtml+xml') {
      throw new ToolError(
        'PAGE_UNSUPPORTED',
        `it is "${kind || 'unknown'}", not a web page or a PDF`,
      );
    }
    const page = await extract(raw, signal, extractTimeoutMs);
    if (!page.text) throw new ToolError('PAGE_EMPTY', 'it has no readable text');
    return { url, ...page };
  };
}

function decode(body: Buffer, charset: string): string {
  try {
    return new TextDecoder(charset).decode(body);
  } catch {
    // A charset nobody knows. Most such pages are UTF-8 anyway.
    return new TextDecoder().decode(body);
  }
}

function extract(html: string, signal: AbortSignal, timeoutMs: number): Promise<Omit<Page, 'url'>> {
  return new Promise((resolve, reject) => {
    const thread = new Worker(new URL('./extract-text.ts', import.meta.url), {
      workerData: html,
      env: {},
      resourceLimits: { maxOldGenerationSizeMb: 256 },
    });
    const limit = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
    const fail = (cause?: unknown) => {
      void thread.terminate();
      reject(new ToolError('PAGE_FAILED', 'its text could not be extracted', { cause }));
    };
    limit.addEventListener('abort', () => fail(limit.reason), { once: true });
    thread.once('message', (page: Omit<Page, 'url'>) => {
      resolve(page);
      void thread.terminate();
    });
    thread.once('error', fail);
    thread.once('exit', () => fail());
  });
}
