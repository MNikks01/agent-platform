import { createServer, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, expect, it } from 'vitest';
import { createOsvAdvisories } from './advisories.ts';

let server: Server | undefined;
afterEach(() => void server?.close());
async function osv(listener: RequestListener) {
  server = createServer(listener);
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
  return createOsvAdvisories(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
}
const wanted = { ecosystem: 'npm', name: 'lodash', version: '4.17.15' } as const;
const options = () => ({ signal: AbortSignal.timeout(5_000) });

it('asks about one version and reads the answer', async () => {
  let asked = '';
  const look = await osv((request, response) => {
    request.on('data', (chunk: Buffer) => (asked += chunk.toString()));
    request.on('end', () =>
      response.end(
        JSON.stringify({
          vulns: [
            { id: 'GHSA-1', summary: 'Injection', database_specific: { severity: 'HIGH' } },
            { id: 'MAL-2' },
          ],
        }),
      ),
    );
  });
  expect(await look(wanted, options())).toEqual([
    { id: 'GHSA-1', summary: 'Injection', severity: 'high' },
    { id: 'MAL-2', summary: '', severity: 'unknown' },
  ]);
  expect(JSON.parse(asked)).toEqual({
    package: { ecosystem: 'npm', name: 'lodash' },
    version: '4.17.15',
  });
});

it('takes an empty answer for no known vulnerability, and nothing else', async () => {
  const empty = await osv((_, response) => response.end('{}'));
  expect(await empty(wanted, options())).toEqual([]);
  server!.close();
  const broken = await osv((_, response) => response.end('<html>'));
  await expect(broken(wanted, options())).rejects.toThrow('unknown form');
  server!.close();
  const down = await osv((_, response) => response.writeHead(503).end());
  await expect(down(wanted, options())).rejects.toThrow('status 503');
  const gone = createOsvAdvisories('http://127.0.0.1:1');
  await expect(gone(wanted, options())).rejects.toThrow('did not answer');
});
