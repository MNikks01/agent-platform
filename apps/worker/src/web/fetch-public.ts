import { ToolError } from '@platform/agent-runtime';
import { guardedRequest, isPublicAddress, readBody } from '@platform/integrations';

const MAX_REDIRECTS = 5;
const MAX_BYTES = 3_000_000;
const MAX_PDF_BYTES = 15_000_000;

export interface FetchPublicOptions {
  signal: AbortSignal;
  /** Tests replace this to reach a local server. */
  isAllowed?: (address: string, port: number) => boolean;
}

/**
 * Fetches a page from an address that a stranger chose. Each redirect is checked like the first
 * address. No cookies, credentials or referrer are sent.
 */
export async function fetchPublic(
  address: string,
  {
    signal,
    isAllowed = (ip, port) => isPublicAddress(ip) && (port === 80 || port === 443),
  }: FetchPublicOptions,
): Promise<{ url: string; contentType: string; body: Buffer }> {
  const headers = {
    'user-agent': 'AgentPlatformResearch/1.0',
    accept: 'text/html,application/xhtml+xml,application/pdf;q=0.9,text/plain;q=0.9',
  };
  let url = new URL(address);
  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
    const response = await guardedRequest(url, { signal, isAllowed, headers });
    const status = response.statusCode ?? 0;
    const { location } = response.headers;
    if (status >= 300 && status < 400 && location) {
      response.destroy();
      if (!URL.canParse(location, url.href))
        throw new ToolError('PAGE_FAILED', 'a redirect is broken');
      url = new URL(location, url);
      continue;
    }
    if (status !== 200) {
      response.destroy();
      throw new ToolError('PAGE_FAILED', `the site answered with status ${status}`);
    }
    const contentType = response.headers['content-type'] ?? '';
    const isPdf = /^\s*application\/pdf\b/i.test(contentType);
    const body = await readBody(response, isPdf ? MAX_PDF_BYTES : MAX_BYTES);
    return { url: url.href, contentType, body };
  }
  throw new ToolError('PAGE_FAILED', 'the site redirects too often');
}
