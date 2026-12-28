import { ROLES, roleHasPermission, type Permission } from '@platform/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, type TestApp, type TestUser } from './harness.ts';

let t: TestApp;
beforeAll(async () => void (t = await startApp()));
afterAll(() => t.stop());

async function newWorkspace() {
  const owner = await t.createUser('owner');
  return { owner, id: await t.createWorkspace(owner) };
}

describe('role enforcement', () => {
  it('matches the permission matrix on every guarded route', async () => {
    const { owner, id } = await newWorkspace();
    const base = `/workspaces/${id}`;
    const routes: [Permission, 'GET' | 'PATCH', string, object?][] = [
      ['workspace:read', 'GET', base],
      ['workspace:update', 'PATCH', base, { name: 'Renamed' }],
      ['member:read', 'GET', `${base}/members`],
      ['member:manage', 'GET', `${base}/invitations`],
      ['audit:read', 'GET', `${base}/audit-logs`],
      ['audit:read', 'GET', `${base}/audit-logs/check`],
      ['execution:read', 'GET', `${base}/performance`],
      ['workspace:export', 'GET', `${base}/export`],
    ];
    for (const role of ROLES) {
      const user = role === 'OWNER' ? owner : await t.addMember(owner, id, role);
      for (const [permission, method, path, body] of routes) {
        const response = await user.call(method, path, body);
        const expected = roleHasPermission(role, permission) ? 200 : 403;
        expect(response.statusCode, `${role} ${method} ${path}`).toBe(expected);
      }
    }
  });

  it('stops an admin from creating, changing or removing owners', async () => {
    const { owner, id } = await newWorkspace();
    const admin = await t.addMember(owner, id, 'ADMIN');
    const members = `/workspaces/${id}/members`;
    const attempts = [
      await admin.call('PATCH', `${members}/${admin.id}`, { role: 'OWNER' }),
      await admin.call('PATCH', `${members}/${owner.id}`, { role: 'VIEWER' }),
      await admin.call('DELETE', `${members}/${owner.id}`),
      await admin.call('POST', `/workspaces/${id}/invitations`, {
        email: 'accomplice@example.com',
        role: 'OWNER',
      }),
    ];
    expect(attempts.map((r) => r.statusCode)).toEqual([403, 403, 403, 403]);
  });

  it('applies a role change to the very next request', async () => {
    const { owner, id } = await newWorkspace();
    const analyst = await t.addMember(owner, id, 'SECURITY_ANALYST');
    expect((await analyst.call('GET', `/workspaces/${id}/audit-logs`)).statusCode).toBe(200);
    await owner.call('PATCH', `/workspaces/${id}/members/${analyst.id}`, { role: 'VIEWER' });
    expect((await analyst.call('GET', `/workspaces/${id}/audit-logs`)).statusCode).toBe(403);
    await owner.call('DELETE', `/workspaces/${id}/members/${analyst.id}`);
    expect((await analyst.call('GET', `/workspaces/${id}`)).statusCode).toBe(404);
  });
});

describe('membership', () => {
  it('lets a viewer leave but not remove others', async () => {
    const { owner, id } = await newWorkspace();
    const viewer = await t.addMember(owner, id, 'VIEWER');
    const members = `/workspaces/${id}/members`;
    expect((await viewer.call('DELETE', `${members}/${owner.id}`)).statusCode).toBe(403);
    expect((await viewer.call('DELETE', `${members}/${viewer.id}`)).statusCode).toBe(204);
  });

  it('refuses to lose the last owner', async () => {
    const { owner, id } = await newWorkspace();
    const self = `/workspaces/${id}/members/${owner.id}`;
    expect((await owner.call('DELETE', self)).statusCode).toBe(409);
    expect((await owner.call('PATCH', self, { role: 'ADMIN' })).statusCode).toBe(409);
  });

  it('keeps one owner when two demote each other at the same moment', async () => {
    for (let round = 0; round < 5; round++) {
      const { owner, id } = await newWorkspace();
      const other = await t.addMember(owner, id, 'OWNER');
      const members = `/workspaces/${id}/members`;
      const results = await Promise.all([
        owner.call('PATCH', `${members}/${other.id}`, { role: 'ADMIN' }),
        other.call('PATCH', `${members}/${owner.id}`, { role: 'ADMIN' }),
      ]);
      expect(results.map((r) => r.statusCode).sort()).toEqual([200, 403]);
    }
  });

  it('pages through members without gaps or repeats', async () => {
    const { owner, id } = await newWorkspace();
    const added = [
      await t.addMember(owner, id, 'VIEWER'),
      await t.addMember(owner, id, 'ENGINEER'),
    ];
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const query: string = cursor ? `&cursor=${cursor}` : '';
      const page = await owner.call('GET', `/workspaces/${id}/members?limit=1${query}`);
      const body = page.json<{ data: { userId: string }[]; nextCursor: string | null }>();
      seen.push(...body.data.map((m) => m.userId));
      cursor = body.nextCursor;
    } while (cursor);
    expect(seen.sort()).toEqual([owner.id, ...added.map((u) => u.id)].sort());
  });
});

describe('invitations', () => {
  const accept = (user: TestUser, id: string, token: string) =>
    user.call('POST', `/workspaces/${id}/invitations/accept`, { token });

  it('works once, only for the invited address', async () => {
    const { owner, id } = await newWorkspace();
    const guest = await t.createUser('guest');
    const thief = await t.createUser('thief');
    await owner.call('POST', `/workspaces/${id}/invitations`, {
      email: guest.email.toUpperCase(),
      role: 'ENGINEER',
    });
    const token = await t.invitationToken(guest.email);
    expect((await accept(thief, id, token)).statusCode).toBe(404);
    expect((await accept(guest, id, token)).statusCode).toBe(204);
    expect((await accept(guest, id, token)).statusCode).toBe(404);
  });

  it('dies when replaced, revoked, or when its sender loses the right to send it', async () => {
    const { owner, id } = await newWorkspace();
    const admin = await t.addMember(owner, id, 'ADMIN');
    const guest = await t.createUser('guest');
    const invite = async (sender: TestUser) => {
      const r = await sender.call('POST', `/workspaces/${id}/invitations`, {
        email: guest.email,
        role: 'VIEWER',
      });
      expect(r.statusCode, r.body).toBe(201);
      return {
        id: r.json<{ data: { id: string } }>().data.id,
        token: await t.invitationToken(guest.email),
      };
    };
    const first = await invite(owner);
    const second = await invite(owner);
    expect((await accept(guest, id, first.token)).statusCode).toBe(404);

    await owner.call('DELETE', `/workspaces/${id}/invitations/${second.id}`);
    expect((await accept(guest, id, second.token)).statusCode).toBe(404);

    const third = await invite(admin);
    await owner.call('PATCH', `/workspaces/${id}/members/${admin.id}`, { role: 'VIEWER' });
    expect((await accept(guest, id, third.token)).statusCode).toBe(404);
  });
});

it('audits each change with its actor and request, and never the token', async () => {
  const { owner, id } = await newWorkspace();
  const engineer = await t.addMember(owner, id, 'ENGINEER');
  const change = await owner.call('PATCH', `/workspaces/${id}/members/${engineer.id}`, {
    role: 'VIEWER',
  });
  const response = await owner.call('GET', `/workspaces/${id}/audit-logs`);
  const entries = response.json<{ data: { action: string }[] }>().data;
  expect(entries.map((e) => e.action)).toEqual([
    'member.role_changed',
    'invitation.accepted',
    'invitation.created',
    'workspace.created',
  ]);
  expect(entries[0]).toMatchObject({
    actorUserId: owner.id,
    targetId: engineer.id,
    requestId: change.headers['x-request-id'],
    metadata: { from: 'ENGINEER', to: 'VIEWER' },
  });
  expect(response.body).not.toContain(await t.invitationToken(engineer.email));
});

it('keeps runs unless a workspace sets a time, of at least a month', async () => {
  const owner = await t.createUser('retention');
  const id = await t.createWorkspace(owner);
  const kept = async () =>
    (await owner.call('GET', `/workspaces/${id}`)).json<{ data: { runRetentionDays: unknown } }>()
      .data.runRetentionDays;
  const set = async (runRetentionDays: unknown) =>
    (await owner.call('PATCH', `/workspaces/${id}`, { runRetentionDays })).statusCode;
  expect(await kept()).toBeNull();
  for (const wrong of [0, 30, 31.5, 3_651, '90']) expect(await set(wrong)).toBe(400);
  expect(await set(90)).toBe(200);
  expect(await kept()).toBe(90);
  expect(await set(null)).toBe(200);
  expect(await kept()).toBeNull();
});
