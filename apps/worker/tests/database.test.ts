import { createDatabase } from '@platform/database';
import { sql } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, beforeAll, expect, inject, it, vi } from 'vitest';

const admin = new pg.Client(inject('adminUrl'));
beforeAll(() => admin.connect());
afterAll(() => admin.end());

const kill = (pid: number) => admin.query('select pg_terminate_backend($1)', [pid]);

it('gets every connection back, however it was lost', async () => {
  const onIdleError = vi.fn();
  const { db, close } = createDatabase({
    url: inject('databaseUrl'),
    maxConnections: 1,
    onIdleError,
  });
  const works = () =>
    db.transaction(async (tx) => {
      const { rows } = await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`);
      return rows[0]!.pid;
    });

  // Lost before BEGIN arrives: the query is sent before the client hears of it.
  const pid = await works();
  await db.execute(sql`select 1`);
  const lost = db.execute(sql`select pg_terminate_backend(pg_backend_pid())`);
  await expect(lost).rejects.toThrow();
  await expect(works()).resolves.not.toBe(pid);

  // Lost while a transaction holds it and no query is running.
  await expect(
    db.transaction(async (tx) => {
      const { rows } = await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`);
      await kill(rows[0]!.pid);
      await vi.waitFor(() => expect(onIdleError).toHaveBeenCalled());
      await tx.execute(sql`select 1`);
    }),
  ).rejects.toThrow();
  await works();

  // BEGIN itself fails. With one connection, a leak would make the next line time out.
  await expect(
    db.transaction(() => Promise.resolve(), { isolationLevel: 'nonsense' as never }),
  ).rejects.toThrow();
  await works();
  await close();
});
