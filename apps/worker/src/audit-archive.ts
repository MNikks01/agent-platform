import { AwsClient } from 'aws4fetch';
import { createHash } from 'node:crypto';
import type { AuditArchive } from './audit.ts';

const DAY_MS = 24 * 60 * 60 * 1000;
const TIMEOUT_MS = 20_000;

/**
 * Copies to a bucket with object lock, on Amazon S3 or something that speaks the same language. The
 * lock is in compliance mode: until it ends nobody can delete a copy, the owner of the bucket included.
 * The key needs the rights to put, lock and get objects, and none to delete.
 */
export function createAuditArchive(settings: {
  url: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  days: number;
}): AuditArchive {
  const { url, region, accessKeyId, secretAccessKey, days } = settings;
  // Tried again in the next round, not here.
  const client = new AwsClient({ accessKeyId, secretAccessKey, region, service: 's3', retries: 0 });
  const request = (address: string, init: RequestInit) =>
    client.fetch(address, {
      ...init,
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  return {
    async store(seal) {
      const name = `${seal.workspaceId}/${String(seal.number).padStart(10, '0')}.json`;
      const address = `${url.replace(/\/+$/, '')}/${name}`;
      const body = JSON.stringify(seal);
      const checksum = createHash('sha256').update(body).digest('base64');
      const put = (condition: Record<string, string>) =>
        request(address, {
          method: 'PUT',
          body,
          headers: {
            'content-type': 'application/json',
            ...condition,
            'x-amz-checksum-sha256': checksum,
            'x-amz-object-lock-mode': 'COMPLIANCE',
            'x-amz-object-lock-retain-until-date': new Date(
              Date.now() + days * DAY_MS,
            ).toISOString(),
          },
        });
      // Never over something that exists.
      const response = await put({ 'if-none-match': '*' });
      if (response.ok) return;
      // Backblaze B2 does not know the condition, so there we look first. If two write at once, both
      // versions stay, and docs/deployment.md says how to notice.
      const unconditional = response.status === 501;
      if (!unconditional && response.status !== 412) {
        throw new Error(`The archive answered ${response.status}`);
      }
      const existing = await request(address, { method: 'GET' });
      if (unconditional && existing.status === 404) {
        const second = await put({});
        if (!second.ok) throw new Error(`The archive answered ${second.status}`);
        return;
      }
      // Written before a crash, or by another worker. Or the log in the database is not the one it was.
      if (!existing.ok) throw new Error(`The archive answered ${existing.status}`);
      const { hash } = (await existing.json()) as { hash?: unknown };
      if (hash !== seal.hash) throw new Error('The archive holds another seal under this number');
    },
  };
}
