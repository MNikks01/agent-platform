import { sql } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as schema from './schema.ts';

export type Database = NodePgDatabase<typeof schema>;
export type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];

export function createDatabase(options: {
  url: string;
  maxConnections: number;
  onIdleError: (error: Error) => void;
}) {
  const pool = new pg.Pool({
    connectionString: options.url,
    max: options.maxConnections,
    connectionTimeoutMillis: 5_000,
    statement_timeout: 15_000,
    idle_in_transaction_session_timeout: 15_000,
    application_name: 'platform',
  });
  // Without a listener, a dropped idle connection would crash the process.
  pool.on('error', options.onIdleError);
  // A connection lost while in use, but between queries, tells only itself. The next query fails.
  pool.on('connect', (client) => client.on('error', options.onIdleError));
  const db = drizzle(pool, { schema });
  // The library's own version never returns the connection when BEGIN fails, so each lost connection
  // could cost the pool one place for good.
  // One wrapper for each connection: making one reads the whole schema, which took a seventh of the
  // API's processor time when every transaction did it.
  const wrappers = new WeakMap<pg.PoolClient, Database>();
  db.transaction = async (work, config) => {
    const client = await pool.connect();
    try {
      let own = wrappers.get(client);
      if (!own) wrappers.set(client, (own = drizzle(client, { schema })));
      return await own.transaction(work, config);
    } finally {
      client.release();
    }
  };
  return { db, close: () => pool.end() };
}

/**
 * Runs `work` in a transaction whose row-level security context is the given user and workspace.
 * This is the only way to reach tenant data: outside it, tenant tables look empty.
 * Set `workspaceId` only after checking membership, or when creating that workspace.
 */
export function withContext<T>(
  db: Database,
  context: { userId: string; workspaceId?: string },
  work: (tx: Transaction) => Promise<T>,
  config?: Parameters<Database['transaction']>[1],
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`select set_config('app.user_id', ${context.userId}, true), set_config('app.workspace_id', ${context.workspaceId ?? ''}, true)`,
    );
    return work(tx);
  }, config);
}
