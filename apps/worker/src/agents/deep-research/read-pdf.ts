import { ToolError } from '@platform/agent-runtime';
import type { Page } from '@platform/agents/deep-research';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const TIMEOUT_MS = 20_000;
const MAX_PAGES = 100;
const MAX_CHARS = 200_000;
const LIBRARY = import.meta.resolve('pdfjs-dist/legacy/build/pdf.mjs');
const LIBRARY_FOLDER = fileURLToPath(new URL('../../', LIBRARY));
const SCRIPT = fileURLToPath(new URL('./extract-pdf.ts', import.meta.url));

const answer = z.object({ title: z.string(), text: z.string() });

/**
 * Reads the text of a PDF that a stranger wrote. A thread is not enough here: it shares the worker's
 * secrets. This process gets no environment, may read only the library, and may write nothing, start
 * nothing and build no code from text. From Node 25 on it has no network either.
 */
export function readPdf(
  data: Buffer,
  signal: AbortSignal,
  /** Tests replace this to see what a hostile PDF that took over the library could reach. */
  library = LIBRARY,
): Promise<Omit<Page, 'url'>> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      process.execPath,
      [
        '--permission',
        `--allow-fs-read=${LIBRARY_FOLDER}`,
        `--allow-fs-read=${SCRIPT}`,
        '--disallow-code-generation-from-strings',
        '--max-old-space-size=256',
        SCRIPT,
        library,
        String(MAX_PAGES),
        String(MAX_CHARS),
      ],
      { env: {}, signal, timeout: TIMEOUT_MS, killSignal: 'SIGKILL', maxBuffer: 5_000_000 },
      (error, stdout) => {
        const fail = (cause: unknown) =>
          reject(new ToolError('PAGE_FAILED', 'the PDF could not be read', { cause }));
        if (error) return fail(error);
        try {
          const { title, text } = answer.parse(JSON.parse(stdout));
          resolve({ title: title.trim(), text: tidy(text) });
        } catch (cause) {
          fail(cause);
        }
      },
    );
    // The process may end before it took everything. The callback above reports why.
    child.stdin!.on('error', () => {});
    child.stdin!.end(data);
  });
}

/** Joins words that were divided at the end of a line, so that a quotation can be found again. */
const tidy = (text: string) =>
  text
    .replace(/(\p{Ll})-\n(\p{Ll})/gu, '$1$2')
    .replace(/[^\S\n]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim();
