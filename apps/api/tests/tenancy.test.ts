import { schema, withContext } from '@platform/database';
import { sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { startApp, type TestApp, type TestUser } from './harness.ts';

let t: TestApp;
let alice: TestUser;
let mallory: TestUser;
let target: string;
let own: string;

beforeAll(async () => {
  t = await startApp();
  alice = await t.createUser('alice');
  mallory = await t.createUser('mallory');
  target = await t.createWorkspace(alice, 'Target');
  own = await t.createWorkspace(mallory, 'Own');
});
afterAll(() => t.stop());

describe('cross-tenant access over HTTP', () => {
  const attempts = (workspaceId: string, userId: string) =>
    [
      ['GET', `/workspaces/${workspaceId}`],
      ['PATCH', `/workspaces/${workspaceId}`, { name: 'Pwned' }],
      ['GET', `/workspaces/${workspaceId}/members`],
      ['PATCH', `/workspaces/${workspaceId}/members/${userId}`, { role: 'VIEWER' }],
      ['DELETE', `/workspaces/${workspaceId}/members/${userId}`],
      ['GET', `/workspaces/${workspaceId}/invitations`],
      ['POST', `/workspaces/${workspaceId}/invitations`, { email: 'm@evil.test', role: 'OWNER' }],
      ['DELETE', `/workspaces/${workspaceId}/invitations/${randomUUID()}`],
      ['POST', `/workspaces/${workspaceId}/invitations/accept`, { token: 'guess' }],
      ['GET', `/workspaces/${workspaceId}/audit-logs`],
      ['GET', `/workspaces/${workspaceId}/audit-logs/check`],
      ['GET', `/workspaces/${workspaceId}/performance`],
      ['GET', `/workspaces/${workspaceId}/feedback`],
      ['GET', `/workspaces/${workspaceId}/executions/${randomUUID()}/feedback`],
      ['GET', `/workspaces/${workspaceId}/export`],
      ['GET', `/workspaces/${workspaceId}/integrations`],
      [
        'PUT',
        `/workspaces/${workspaceId}/integrations/loki`,
        { url: 'https://evil.test', credential: { type: 'none' } },
      ],
      ['POST', `/workspaces/${workspaceId}/integrations/loki/check`],
      ['DELETE', `/workspaces/${workspaceId}/integrations/loki`],
      ['GET', `/workspaces/${workspaceId}/alerts`],
      ['POST', `/workspaces/${workspaceId}/alerts/key`],
      ['DELETE', `/workspaces/${workspaceId}/alerts/key`],
    ] as const;

  it('answers a stranger exactly as if the workspace did not exist', async () => {
    const strip = (body: string) => body.replace(/"requestId":"[^"]+"/, '');
    const missing = attempts(randomUUID(), alice.id);
    for (const [i, [method, path, body]] of attempts(target, alice.id).entries()) {
      const real = await mallory.call(method, path, body);
      const absent = await mallory.call(method, missing[i]![1], body);
      expect(real.statusCode, `${method} ${path}`).toBe(404);
      expect(strip(real.body)).toBe(strip(absent.body));
    }
    const still = await alice.call('GET', `/workspaces/${target}`);
    expect(still.json()).toMatchObject({ data: { name: 'Target', role: 'OWNER' } });
  });

  it('cannot reach another tenant through ids nested under its own workspace', async () => {
    const guest = await t.createUser('guest');
    await alice.call('POST', `/workspaces/${target}/invitations`, {
      email: guest.email,
      role: 'VIEWER',
    });
    const listed = await alice.call('GET', `/workspaces/${target}/invitations`);
    const [invitation] = listed.json<{ data: { id: string }[] }>().data;

    const revoke = await mallory.call('DELETE', `/workspaces/${own}/invitations/${invitation!.id}`);
    expect(revoke.statusCode).toBe(404);
    const demote = await mallory.call('PATCH', `/workspaces/${own}/members/${alice.id}`, {
      role: 'VIEWER',
    });
    expect(demote.statusCode).toBe(404);
  });

  it('lists only the caller’s workspaces', async () => {
    const response = await mallory.call('GET', '/workspaces');
    expect(response.json<{ data: { id: string }[] }>().data.map((w) => w.id)).toEqual([own]);
  });
});

describe('row-level security, with the API’s own checks out of the way', () => {
  const tenantTables = [
    schema.workspace,
    schema.workspaceMember,
    schema.workspaceInvitation,
    schema.auditLog,
  ];

  it('shows nothing without a context', async () => {
    for (const table of tenantTables) expect(await t.db.select().from(table)).toEqual([]);
  });

  it('ignores a missing WHERE clause', async () => {
    const context = { userId: mallory.id, workspaceId: own };
    const rows = await withContext(t.db, context, (tx) => tx.select().from(schema.auditLog));
    expect(new Set(rows.map((r) => r.workspaceId))).toEqual(new Set([own]));
    const updated = await withContext(t.db, context, (tx) =>
      tx.update(schema.workspace).set({ name: 'Mine' }).returning(),
    );
    expect(updated.map((w) => w.id)).toEqual([own]);
  });

  it('refuses writes into another workspace', async () => {
    const write = withContext(t.db, { userId: mallory.id, workspaceId: own }, (tx) =>
      tx
        .insert(schema.workspaceMember)
        .values({ workspaceId: target, userId: mallory.id, role: 'OWNER' }),
    );
    await expect(write).rejects.toMatchObject({ cause: { code: '42501' } });
  });

  it('does not leak a context into the next transaction on the same connection', async () => {
    await withContext(t.db, { userId: alice.id, workspaceId: target }, async () => {});
    const rows = await t.db.execute(sql`select current_setting('app.workspace_id', true) as id`);
    expect(rows.rows[0]?.id || null).toBeNull();
  });

  it('keeps audit entries append-only for the application', async () => {
    const context = { userId: alice.id, workspaceId: target };
    const rewrite = withContext(t.db, context, (tx) =>
      tx.update(schema.auditLog).set({ action: 'x' }),
    );
    await expect(rewrite).rejects.toMatchObject({ cause: { code: '42501' } });
    const erase = withContext(t.db, context, (tx) => tx.delete(schema.auditLog));
    await expect(erase).rejects.toMatchObject({ cause: { code: '42501' } });
  });

  // Guards future migrations: a new tenant table without protection fails here.
  it('covers every table that has a workspace_id, and the app role cannot bypass it', async () => {
    const admin = new pg.Client({ connectionString: inject('adminUrl') });
    await admin.connect();
    try {
      const unprotected = await admin.query(`
        select c.relname from pg_class c
        join pg_attribute a on a.attrelid = c.oid and a.attname = 'workspace_id'
        where c.relkind in ('r', 'p') and c.relnamespace = 'public'::regnamespace
          and (not c.relrowsecurity
               or not exists (select 1 from pg_policy p where p.polrelid = c.oid)
               or not a.attnotnull)`);
      expect(unprotected.rows).toEqual([]);
      const role = await admin.query(`
        select rolsuper or rolbypassrls or exists (
          select 1 from pg_class where relowner = r.oid) as privileged
        from pg_roles r where rolname = 'platform_app'`);
      expect(role.rows).toEqual([{ privileged: false }]);
    } finally {
      await admin.end();
    }
  });
});
