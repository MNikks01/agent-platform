import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate as runMigrations } from 'drizzle-orm/node-postgres/migrator';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { APP_ROLE, AUDITOR_ROLE } from './schema.ts';

const MIGRATIONS = fileURLToPath(new URL('../migrations', import.meta.url));
const LOCK_KEY = 7_203_114;

/** Creates or updates the restricted application role, then applies pending migrations. */
export async function migrate(adminUrl: string, appUrl: string): Promise<void> {
  const app = new URL(appUrl);
  if (app.username !== APP_ROLE || !app.password) {
    throw new Error(`DATABASE_URL must log in as "${APP_ROLE}" with a password`);
  }
  const client = new pg.Client({ connectionString: adminUrl });
  await client.connect();
  try {
    // Session lock: two deploys running this at once take turns. Closing the connection frees it.
    await client.query('select pg_advisory_lock($1)', [LOCK_KEY]);
    const exists = await client.query('select 1 from pg_roles where rolname = $1', [APP_ROLE]);
    const verb = exists.rowCount ? 'alter' : 'create';
    const statement = await client.query<{ ddl: string }>(
      `select format('${verb} role %I login password %L', $1::text, $2::text) as ddl`,
      [APP_ROLE, decodeURIComponent(app.password)],
    );
    await client.query(statement.rows[0]!.ddl);
    // Without a password or the right to sign in. An operator gives it both when somebody verifies.
    const auditor = await client.query('select 1 from pg_roles where rolname = $1', [AUDITOR_ROLE]);
    if (!auditor.rowCount) await client.query(`create role ${AUDITOR_ROLE} nologin`);
    const unsafe = await client.query(
      'select 1 from pg_roles where rolname = $1 and (rolsuper or rolbypassrls)',
      [APP_ROLE],
    );
    if (unsafe.rowCount) throw new Error(`"${APP_ROLE}" must not bypass row-level security`);
    await runMigrations(drizzle(client), { migrationsFolder: MIGRATIONS });
  } finally {
    await client.end();
  }
}

if (import.meta.main) {
  const { DATABASE_ADMIN_URL, DATABASE_URL } = process.env;
  if (!DATABASE_ADMIN_URL || !DATABASE_URL) {
    throw new Error('DATABASE_ADMIN_URL and DATABASE_URL are required');
  }
  await migrate(DATABASE_ADMIN_URL, DATABASE_URL);
  process.stdout.write('Migrations applied\n');
}
