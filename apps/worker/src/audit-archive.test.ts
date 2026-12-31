import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { createAuditArchive } from './audit-archive.ts';

/** Answers like Backblaze B2, which knows no `If-None-Match`. S3 itself: `tests/audit.test.ts`. */
let stored = new Map<string, string>();
let writes: Record<string, unknown>[] = [];
let refuse: number | undefined;
const server = createServer((request, response) => {
  let body = '';
  request.on('data', (chunk: Buffer) => (body += chunk.toString()));
  request.on('end', () => {
    const path = request.url!;
    if (request.method === 'GET') {
      response.statusCode = stored.has(path) ? 200 : 404;
      return response.end(stored.get(path));
    }
    if (request.headers['if-none-match']) response.statusCode = 501;
    else if (refuse) response.statusCode = refuse;
    else {
      writes.push(request.headers);
      stored.set(path, body);
    }
    return response.end();
  });
});
beforeAll(() => new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve)));
afterAll(() => server.close());
beforeEach(() => {
  stored = new Map();
  writes = [];
  refuse = undefined;
});

const seal = { workspaceId: 'w', number: 1, hash: 'a', signature: 's', previous: '', entries: [] };
const store = (hash = 'a') =>
  createAuditArchive({
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/bucket`,
    region: 'us-east-005',
    accessKeyId: 'id',
    secretAccessKey: 'made-up',
    days: 1,
  }).store({ ...seal, hash });

it('writes a locked copy where the condition is not known', async () => {
  await store();
  expect([...stored.keys()]).toEqual(['/bucket/w/0000000001.json']);
  expect(writes).toHaveLength(1);
  expect(writes[0]).toMatchObject({ 'x-amz-object-lock-mode': 'COMPLIANCE' });
  expect(writes[0]).toHaveProperty('x-amz-checksum-sha256');
});

it('does not write a copy twice, nor over another one', async () => {
  await store();
  await store();
  await expect(store('b')).rejects.toThrow('The archive holds another seal under this number');
  expect(writes).toHaveLength(1);
});

it('says so when the copy is refused', async () => {
  refuse = 403;
  await expect(store()).rejects.toThrow('The archive answered 403');
});
