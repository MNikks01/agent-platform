import { ToolError } from '@platform/agent-runtime';
import { lookup } from 'node:dns';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP, type LookupFunction } from 'node:net';

const refused = () => new ToolError('ADDRESS_REFUSED', 'the address is not on the public internet');

/**
 * Sends one request, GET if nothing else is said, to an address that someone else chose. The name is resolved here and the
 * socket connects to the very address that was checked, so DNS cannot answer differently in between.
 * Redirects are returned, not followed. Rejects with ToolError ADDRESS_REFUSED or UNREACHABLE.
 */
export async function guardedRequest(
  url: URL,
  options: {
    signal: AbortSignal;
    headers: Record<string, string>;
    isAllowed: (address: string, port: number) => boolean;
    /** Trusted instead of the usual certificate authorities. */
    ca?: string;
    /** Makes it a PATCH request with this body. */
    patch?: string;
  },
): Promise<IncomingMessage> {
  const { signal, headers, isAllowed, ca, patch } = options;
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password) {
    throw refused();
  }
  const port = Number(url.port) || (url.protocol === 'https:' ? 443 : 80);
  // Node connects to a literal address without asking `lookup`, so it is checked here.
  const literal = url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(literal) && !isAllowed(literal, port)) throw refused();

  const checkedLookup: LookupFunction = (hostname, lookupOptions, callback) => {
    lookup(hostname, { ...lookupOptions, all: true }, (error, addresses) => {
      if (error) return callback(error, '');
      // One internal answer is enough to refuse: an honest public name has none.
      const allowed = addresses.length > 0 && addresses.every((a) => isAllowed(a.address, port));
      if (!allowed) return callback(refused(), '');
      if (lookupOptions.all) return callback(null, addresses);
      callback(null, addresses[0]!.address, addresses[0]!.family);
    });
  };
  const request = url.protocol === 'https:' ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    request(url, {
      // No shared agent: a pooled connection would skip the check.
      agent: false,
      method: patch === undefined ? 'GET' : 'PATCH',
      lookup: checkedLookup,
      ...(ca && { ca }),
      signal,
      // Plain bytes only. A compressed answer could unpack to any size.
      headers: { ...headers, 'accept-encoding': 'identity' },
    })
      .on('response', resolve)
      .on('error', (cause) => {
        if (signal.aborted || cause instanceof ToolError) return reject(cause);
        reject(new ToolError('UNREACHABLE', 'it could not be reached', { cause }));
      })
      .end(patch);
  });
}

/** Reads an answer up to a size, and refuses a compressed one. */
export async function readBody(response: IncomingMessage, maxBytes: number): Promise<Buffer> {
  if ((response.headers['content-encoding'] ?? 'identity') !== 'identity') {
    response.destroy();
    throw new ToolError('ANSWER_COMPRESSED', 'it sent compressed data we did not ask for');
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of response as AsyncIterable<Buffer>) {
    size += chunk.length;
    // Leaving the loop also closes the connection.
    if (size > maxBytes) throw new ToolError('ANSWER_TOO_LARGE', 'the answer is too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
