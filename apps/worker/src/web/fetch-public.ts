import { ToolError } from '@platform/agent-runtime';
import ipaddr from 'ipaddr.js';
import { lookup } from 'node:dns';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP, type LookupFunction } from 'node:net';

const MAX_REDIRECTS = 5;
const MAX_BYTES = 3_000_000;

/** Only ordinary internet addresses. Private, loopback, link-local, metadata and tunnels are not. */
export function isPublicAddress(address: string): boolean {
  return ipaddr.isValid(address) && ipaddr.process(address).range() === 'unicast';
}

const refused = () => new ToolError('ADDRESS_REFUSED', 'the address is not on the public internet');

export interface FetchPublicOptions {
  signal: AbortSignal;
  /** Tests replace this to reach a local server. */
  isAllowed?: (address: string, port: number) => boolean;
}

/**
 * Fetches an address that a stranger chose. The name is resolved here and the socket connects to the
 * very address that was checked, so DNS cannot answer differently in between. Each redirect starts
 * over. No cookies, credentials or referrer are sent.
 */
export async function fetchPublic(
  address: string,
  {
    signal,
    isAllowed = (ip, port) => isPublicAddress(ip) && (port === 80 || port === 443),
  }: FetchPublicOptions,
): Promise<{ url: string; contentType: string; body: Buffer }> {
  let url = new URL(address);
  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
    const response = await open(url, signal, isAllowed);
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
    const body = await readBody(response);
    return { url: url.href, contentType: response.headers['content-type'] ?? '', body };
  }
  throw new ToolError('PAGE_FAILED', 'the site redirects too often');
}

function open(
  url: URL,
  signal: AbortSignal,
  isAllowed: NonNullable<FetchPublicOptions['isAllowed']>,
): Promise<IncomingMessage> {
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password) {
    throw refused();
  }
  const port = Number(url.port) || (url.protocol === 'https:' ? 443 : 80);
  // Node connects to a literal address without asking `lookup`, so it is checked here.
  const literal = url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(literal) && !isAllowed(literal, port)) throw refused();

  const checkedLookup: LookupFunction = (hostname, options, callback) => {
    lookup(hostname, { ...options, all: true }, (error, addresses) => {
      if (error) return callback(error, '');
      // One internal answer is enough to refuse: an honest public name has none.
      const allowed = addresses.length > 0 && addresses.every((a) => isAllowed(a.address, port));
      if (!allowed) return callback(refused(), '');
      if (options.all) return callback(null, addresses);
      callback(null, addresses[0]!.address, addresses[0]!.family);
    });
  };
  const request = url.protocol === 'https:' ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    request(url, {
      // No shared agent: a pooled connection would skip the check.
      agent: false,
      lookup: checkedLookup,
      signal,
      headers: {
        'user-agent': 'AgentPlatformResearch/1.0',
        accept: 'text/html,application/xhtml+xml,text/plain;q=0.9',
        'accept-encoding': 'identity',
      },
    })
      .on('response', resolve)
      .on('error', (cause) => {
        if (signal.aborted || cause instanceof ToolError) return reject(cause);
        reject(new ToolError('PAGE_FAILED', 'the site could not be reached', { cause }));
      })
      .end();
  });
}

async function readBody(response: IncomingMessage): Promise<Buffer> {
  // Asked for plain bytes. A compressed answer could unpack to any size.
  if ((response.headers['content-encoding'] ?? 'identity') !== 'identity') {
    response.destroy();
    throw new ToolError('PAGE_FAILED', 'the site sent compressed data we did not ask for');
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of response as AsyncIterable<Buffer>) {
    size += chunk.length;
    // Leaving the loop also closes the connection.
    if (size > MAX_BYTES) throw new ToolError('PAGE_TOO_LARGE', 'the page is too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
