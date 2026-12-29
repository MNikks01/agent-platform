import { schema, withContext, writeAudit } from '@platform/database';
import { AwsClient } from 'aws4fetch';
import { asc, sql } from 'drizzle-orm';
import { generateKeyPairSync, type KeyObject } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import pg from 'pg';
import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { verifyAudit } from '../../../packages/database/src/verify-audit.ts';
import { createAuditArchive } from '../src/audit-archive.ts';
import { completeAuditSeals, sealAuditLogs } from '../src/audit.ts';
import { startRuntime, type Runtime } from './harness.ts';

const { auditSeal, workspace } = schema;
/** Speaks S3 and has object lock. */
const STORE =
  'rustfs/rustfs@sha256:2b7ab5b97481d4670de29826b09999ec809ad94e1825cec39642023477742620';
const account = {
  accessKeyId: 'tester',
  secretAccessKey: ['made', 'up', 'here'].join('-'),
  region: 'us-east-1',
};
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const pem = (key: KeyObject) => key.export({ type: 'spki', format: 'pem' });

let r: Runtime;
let admin: pg.Client;
let store: StartedTestContainer;
let bucket: string;
let auditorUrl: string;
const s3 = new AwsClient({ ...account, service: 's3', retries: 0 });
const log = { info: vi.fn(), error: vi.fn() };

beforeAll(async () => {
  [r, store] = await Promise.all([
    startRuntime(9),
    new GenericContainer(STORE)
      .withEnvironment({
        RUSTFS_ACCESS_KEY: account.accessKeyId,
        RUSTFS_SECRET_KEY: account.secretAccessKey,
      })
      .withExposedPorts(9000)
      .withWaitStrategy(Wait.forListeningPorts())
      .start(),
  ]);
  admin = new pg.Client(r.adminUrl);
  await admin.connect();
  await admin.query(`alter role platform_auditor login password 'auditor'`);
  const url = new URL(r.adminUrl);
  url.username = 'platform_auditor';
  url.password = 'auditor';
  auditorUrl = url.href;
  bucket = `http://${store.getHost()}:${store.getMappedPort(9000)}/audit`;
  await vi.waitFor(
    async () => {
      const headers = { 'x-amz-bucket-object-lock-enabled': 'true' };
      expect((await s3.fetch(bucket, { method: 'PUT', headers })).status).toBe(200);
    },
    { timeout: 30_000, interval: 500 },
  );
});
afterAll(async () => {
  await admin.query('alter role platform_auditor nologin password null');
  await admin.end();
  await Promise.all([r.stop(), store.stop()]);
});

let id: string;
/** Copies of this test only. */
let folder: string;
/** A workspace of its own, with two seals: two entries and one. */
beforeEach(async () => {
  log.error.mockClear();
  await admin.query('delete from audit_log');
  await admin.query('delete from audit_seal');
  id = crypto.randomUUID();
  folder = `${bucket}/${id}`;
  await withContext(r.db, tenant(), (tx) => tx.insert(workspace).values({ id, name: 'Audited' }));
  await write('first', 'second');
  await sealAuditLogs(r.db, log);
  await write('third');
  await sealAuditLogs(r.db, log);
});

const tenant = () => ({ workspaceId: id, userId: r.owner.userId });
const write = (...names: string[]) =>
  withContext(r.db, tenant(), async (tx) => {
    for (const name of names) {
      await writeAudit(tx, {
        workspaceId: id,
        actorUserId: r.owner.userId,
        action: 'workspace.updated',
        target: ['workspace', id],
        metadata: { name, text: 'ünïcödé "quoted" \u2028' },
        requestId: 'test',
      });
    }
  });
const seals = () =>
  withContext(r.db, tenant(), (tx) => tx.select().from(auditSeal).orderBy(asc(auditSeal.number)));
const archive = () => createAuditArchive({ ...account, url: folder, days: 1 });
const complete = () => completeAuditSeals(r.db, { key: privateKey, archive: archive() }, log);
const fileOf = (number: number) => `${id}/${String(number).padStart(10, '0')}.json`;

/** Checks the database, and the copies too if a folder with them is given. */
const verify = (directory?: string, key = publicKey) =>
  verifyAudit({ publicKeys: [pem(key)], directory, database: auditorUrl });

/** What an operator does with the copies before checking them. */
async function download(numbers: number[]) {
  const directory = await mkdtemp(join(tmpdir(), 'audit-'));
  for (const number of numbers) {
    const file = join(directory, fileOf(number));
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, await (await s3.fetch(`${folder}/${fileOf(number)}`)).text());
  }
  return directory;
}

/** Changes an entry as the owner of the database could, and makes every hash fit again. */
async function forge() {
  await admin.query(
    `update audit_log set metadata = '{"name":"forged"}' where workspace_id = $1 and seal = 1`,
    [id],
  );
  const { rows } = await admin.query<{ seal: number; digests: string }>(
    `select seal, string_agg(audit_digest(l), '' order by id) as digests
     from audit_log l where workspace_id = $1 group by seal order by seal`,
    [id],
  );
  let previous = '';
  for (const { seal, digests } of rows) {
    const changed = await admin.query<{ hash: string }>(
      `update audit_seal set hash = audit_seal_hash($2, $3, $4)
       where workspace_id = $1 and number = $3 returning hash`,
      [id, previous, seal, digests],
    );
    previous = changed.rows[0]!.hash;
  }
  const { rows: broken } = await withContext(r.db, tenant(), (tx) =>
    tx.execute(sql`select first_broken_seal() as seal`),
  );
  // The hashes alone notice nothing any more.
  expect(broken).toEqual([{ seal: null }]);
}

it('signs and copies every seal, so that others can check them without the platform', async () => {
  expect((await verify()).problems).toHaveLength(2);
  await complete();
  expect(log.error).not.toHaveBeenCalled();
  for (const seal of await seals()) {
    expect(seal).toMatchObject({
      signature: expect.any(String) as unknown,
      archivedAt: expect.any(Date) as unknown,
    });
  }
  const directory = await download([1, 2]);
  expect(await verify(directory)).toEqual({ seals: 4, problems: [] });
  // Nothing is left to do, and doing it again changes nothing.
  const before = await seals();
  await complete();
  expect(await seals()).toEqual(before);
});

it('checks as a command, which fails if anything is wrong or nothing was found', async () => {
  await complete();
  const directory = await download([1, 2]);
  const key = join(directory, 'public.pem');
  await writeFile(key, pem(publicKey));
  const run = (...args: string[]) =>
    new Promise<{ code: unknown; text: string }>((done) => {
      const env = { ...process.env, AUDITOR_DATABASE_URL: auditorUrl };
      const command = ['packages/database/src/verify-audit.ts', ...args];
      execFile(process.execPath, command, { env }, (error, text) =>
        done({ code: error?.code ?? 0, text }),
      );
    });
  const all = ['--key', key, '--database', directory];
  expect(await run(...all)).toEqual({ code: 0, text: '4 seals checked, 0 problems\n' });
  await forge();
  expect(await run(...all)).toMatchObject({
    code: 1,
    text: expect.stringContaining('false') as unknown,
  });
  const empty = await mkdtemp(join(tmpdir(), 'audit-'));
  expect(await run('--key', key, empty)).toMatchObject({ code: 1 });
  expect(await run('--database')).toMatchObject({ code: 2 });
});

it('finds a forged log although all its hashes fit', async () => {
  await complete();
  await forge();
  const { problems } = await verify(await download([1, 2]));
  expect(problems).toEqual([
    `${id}, database: seal 1 has a false signature`,
    `${id}, database: seal 2 has a false signature`,
    `${id}: seal 1 differs between copy and database`,
    `${id}: seal 2 differs between copy and database`,
  ]);
});

it('does not sign a forged log again once there is a copy', async () => {
  await complete();
  await forge();
  await admin.query('update audit_seal set signature = null, archived_at = null');
  await complete();
  expect(log.error).toHaveBeenCalledTimes(2);
  expect((await seals()).map(({ signature }) => signature)).toEqual([null, null]);
});

it('does not sign a seal that does not fit its entries, and goes on with the others', async () => {
  await admin.query(`delete from audit_log where workspace_id = $1 and seal = 1`, [id]);
  await complete();
  expect(log.error).toHaveBeenCalledOnce();
  expect((await seals()).map(({ signature }) => signature !== null)).toEqual([false, true]);
});

it('notices that the newest entries are gone, which only the copies show', async () => {
  await complete();
  const directory = await download([1, 2]);
  await admin.query('delete from audit_log where seal = 2');
  await admin.query('delete from audit_seal where number = 2');
  expect((await verify()).problems).toEqual([]);
  expect((await verify(directory)).problems).toEqual([
    `${id}: seal 2 differs between copy and database`,
  ]);
});

it('notices when sealing or copying has stopped for an hour', async () => {
  await complete();
  const directory = await download([1]);
  expect((await verify(directory)).problems).toEqual([]);
  await write('fourth');
  await admin.query(`update audit_seal set sealed_at = now() - interval '61 minutes'`);
  await admin.query(
    `update audit_log set created_at = now() - interval '61 minutes' where seal is null`,
  );
  expect((await verify(directory)).problems).toEqual([
    `${id}: entries have waited for a seal for an hour`,
    `${id}: seal 2 has no copy`,
  ]);
});

it('finds a changed or missing copy, and a key that is not the right one', async () => {
  await complete();
  const directory = await download([1, 2]);
  const file = join(directory, fileOf(1));
  const text = await readFile(file, 'utf8');
  await writeFile(file, text.replace('second', 'nobody'));
  expect((await verify(directory)).problems).toEqual([
    `${id}, copy: seal 1 does not fit its entries`,
  ]);
  await rm(file);
  expect((await verify(directory)).problems).toEqual([
    `${id}, copy: seal 2 stands where seal 1 should be`,
    `${id}, copy: seal 2 does not follow the one before`,
  ]);
  const other = generateKeyPairSync('ed25519').publicKey;
  expect((await verify(undefined, other)).problems).toHaveLength(2);
  // After a new key, both are given.
  const both = { publicKeys: [pem(other), pem(publicKey)], database: auditorUrl };
  expect((await verifyAudit(both)).problems).toEqual([]);
});

it('writes copies that nobody can replace or delete', async () => {
  await complete();
  const address = `${folder}/${fileOf(1)}`;
  const version = (await s3.fetch(address)).headers.get('x-amz-version-id');
  expect(version).toBeTruthy();
  const removed = await s3.fetch(`${address}?versionId=${version}`, { method: 'DELETE' });
  expect(removed.status).toBe(403);
  const [seal] = await seals();
  const other = {
    workspaceId: id,
    number: 1,
    previous: '',
    hash: 'x',
    signature: 'x',
    entries: [],
  };
  await expect(archive().store(other)).rejects.toThrow('The archive holds another seal');
  expect(await (await s3.fetch(address)).json()).toMatchObject({ hash: seal!.hash });
});

it('waits while the archive cannot be reached, and catches up later', async () => {
  const away = createAuditArchive({ ...account, url: 'http://127.0.0.1:1/audit', days: 1 });
  await completeAuditSeals(r.db, { key: privateKey, archive: away }, log);
  expect(log.error).toHaveBeenCalledTimes(2);
  expect((await seals()).every(({ archivedAt }) => archivedAt === null)).toBe(true);
  await complete();
  expect((await seals()).every(({ archivedAt }) => archivedAt !== null)).toBe(true);
});

it('lets the auditor read audit logs only, and the application change no signature', async () => {
  await complete();
  const auditor = new pg.Client(auditorUrl);
  await auditor.connect();
  try {
    expect((await auditor.query('select 1 from audit_log')).rowCount).toBe(3);
    for (const statement of [
      `update audit_log set action = 'x'`,
      `delete from audit_seal`,
      `select * from workspace`,
      `select * from "user"`,
      `select seal_audit_log(1)`,
      `select complete_audit_seal('${id}', 1, 'x', true)`,
    ]) {
      await expect(auditor.query(statement), statement).rejects.toThrow('permission denied');
    }
  } finally {
    await auditor.end();
  }
  const before = await seals();
  await r.db.execute(sql`select complete_audit_seal(${id}, 1, 'x', false)`);
  expect(await seals()).toEqual(before);
  await expect(r.db.execute(sql`update audit_seal set signature = 'x'`)).rejects.toThrow();
});
