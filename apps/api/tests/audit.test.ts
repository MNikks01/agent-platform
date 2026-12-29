import type { AuditCheck } from '@platform/contracts';
import { sql } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, expect, inject, it } from 'vitest';
import { startApp, type TestApp, type TestUser } from './harness.ts';

let t: TestApp;
let owner: TestUser;
let id: string;
/** Whoever holds the database may do anything. The application may not. */
const admin = new pg.Client(inject('adminUrl'));
beforeAll(async () => {
  await admin.connect();
  t = await startApp();
  owner = await t.createUser('owner');
});
afterAll(async () => {
  await t.stop();
  await admin.end();
});

const seal = () => t.db.execute(sql`select * from seal_audit_log(5000)`);
const rename = (name: string) => owner.call('PATCH', `/workspaces/${id}`, { name });
const check = async (fingerprint?: string) => {
  const query = fingerprint ? `?fingerprint=${fingerprint}` : '';
  const response = await owner.call('GET', `/workspaces/${id}/audit-logs/check${query}`);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<{ data: AuditCheck }>().data;
};

/** Two seals: the first over two entries, the second over one. */
beforeEach(async () => {
  id = await t.createWorkspace(owner);
  await rename('First');
  await seal();
  await rename('Second');
  await seal();
});

it('covers every entry, and shows what is still too new', async () => {
  const before = await check();
  expect(before).toMatchObject({
    seals: expect.any(Number) as number,
    copied: 0,
    sealed: 3,
    unsealed: 0,
    broken: null,
    matches: null,
  });
  expect(before.fingerprint).toMatch(/^2-[0-9a-f]{64}$/);
  await rename('Third');
  expect(await check()).toMatchObject({ sealed: 3, unsealed: 1, broken: null });
  await seal();
  // A fingerprint stays good while the log grows.
  expect(await check(before.fingerprint!)).toMatchObject({
    sealed: 4,
    broken: null,
    matches: true,
  });
});

const changed = `seal = 1 and action = 'workspace.updated'`;
it.each([
  ['a changed entry', 1, `update audit_log set metadata = '{"name":"x"}' where ${changed}`],
  ['another time', 1, `update audit_log set created_at = now() where ${changed}`],
  ['a deleted entry', 2, `delete from audit_log where seal = 2`],
  [
    'an entry added later',
    2,
    `insert into audit_log (workspace_id, actor_user_id, action, target_type, target_id, request_id, seal)
     select workspace_id, actor_user_id, 'x', 'x', 'x', 'x', 2 from audit_log where seal = 2`,
  ],
  ['an entry taken out of its seal', 1, `update audit_log set seal = null where ${changed}`],
  ['a seal that was replaced', 1, `update audit_seal set hash = 'x' where number = 1`],
])('notices %s', async (_, number, change) => {
  const { rowCount } = await admin.query(`${change} and workspace_id = '${id}'`);
  expect(rowCount).toBe(1);
  expect((await check()).broken?.number).toBe(number);
});

it('shows with an earlier fingerprint that the end was cut off or all was computed again', async () => {
  const { fingerprint } = await check();
  await admin.query(`delete from audit_log where seal = 2 and workspace_id = $1`, [id]);
  await admin.query(`delete from audit_seal where number = 2 and workspace_id = $1`, [id]);
  // The rest still fits together, so only what was noted elsewhere shows it.
  expect(await check()).toMatchObject({ broken: null, sealed: 2 });
  expect(await check(fingerprint!)).toMatchObject({ matches: false });
  await rename('Again');
  await seal();
  expect(await check(fingerprint!)).toMatchObject({ broken: null, matches: false });
});

it('does not let the application change or make up seals', async () => {
  for (const statement of [
    sql`update audit_seal set hash = 'x'`,
    sql`delete from audit_seal`,
    sql`insert into audit_seal (workspace_id, number, entries, hash) values (${id}, 9, 1, 'x')`,
    sql`update audit_log set seal = null`,
  ]) {
    await expect(t.db.execute(statement)).rejects.toMatchObject({ cause: { code: '42501' } });
  }
});

it('seals once when several workers try, and refuses what is no fingerprint', async () => {
  await rename('Third');
  await Promise.all([seal(), seal(), seal()]);
  expect((await check()).fingerprint).toMatch(/^3-/);
  const wrong = await owner.call('GET', `/workspaces/${id}/audit-logs/check?fingerprint=3-abc`);
  expect(wrong.statusCode).toBe(400);
});
