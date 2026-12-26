import { ToolError } from '@platform/agent-runtime';
import type { Page, ResearchAdapters } from '@platform/agents';
import { Worker } from 'node:worker_threads';
import { fetchPublic, type FetchPublicOptions } from './fetch-public.ts';

const EXTRACT_TIMEOUT_MS = 10_000;

export function createPageReader(
  options: Pick<FetchPublicOptions, 'isAllowed'> = {},
): ResearchAdapters['readPage'] {
  return async (address, { signal }) => {
    const { url, contentType, body } = await fetchPublic(address, { ...options, signal });
    const [type = '', ...parameters] = contentType.toLowerCase().split(';');
    const charset = /charset="?([\w-]+)/.exec(parameters.join(';'))?.[1] ?? 'utf-8';
    const raw = decode(body, charset);
    const kind = type.trim();
    if (kind === 'text/plain') return { url, title: '', text: raw };
    if (kind !== 'text/html' && kind !== 'application/xhtml+xml') {
      throw new ToolError('PAGE_UNSUPPORTED', `it is "${kind || 'unknown'}", not a web page`);
    }
    const page = await extract(raw, signal);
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

function extract(html: string, signal: AbortSignal): Promise<Omit<Page, 'url'>> {
  return new Promise((resolve, reject) => {
    const thread = new Worker(new URL('./extract-text.ts', import.meta.url), {
      workerData: html,
      env: {},
      resourceLimits: { maxOldGenerationSizeMb: 256 },
    });
    const limit = AbortSignal.any([signal, AbortSignal.timeout(EXTRACT_TIMEOUT_MS)]);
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
