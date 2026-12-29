import { createDatabase } from '@platform/database';
import { createLogger } from '@platform/observability';
import { sql } from 'drizzle-orm';
import { createAuditArchive } from './audit-archive.ts';
import { completeAuditSeals, sealAuditLogs } from './audit.ts';
import { every, serveHealth, stopOnSignal } from './process.ts';
import { archiveSettings, loadSignerConfig } from './signer-config.ts';

/**
 * Signs the seals of the audit log and copies them. It runs apart from the worker, which reads files and
 * pages of strangers: a hole there must not give anybody the key. So nothing here may talk to a model, a
 * customer's system or a website, and nothing may listen except the health check.
 */
const config = loadSignerConfig(process.env);
const log = createLogger(config.LOG_LEVEL);
const settings = archiveSettings(config);
const archive = settings && createAuditArchive(settings);
const key = config.AUDIT_SIGNING_KEY;
const database = createDatabase({
  url: config.DATABASE_URL,
  maxConnections: 2,
  onIdleError: (err) => log.error({ err }, 'idle database connection failed'),
});

const stopping = new AbortController();
const work = every({ name: 'sign', ms: 10_000, log, stop: stopping.signal }, async () => {
  if (!key) return;
  // Workers seal too. Here it also happens when none of them runs, or one refuses.
  await sealAuditLogs(database.db, log);
  await completeAuditSeals(database.db, { key, ...(archive && { archive }) }, log);
});
const health = serveHealth({ host: config.SIGNER_HOST, port: config.SIGNER_PORT, log }, () =>
  database.db.execute(sql`select 1`),
);
stopOnSignal({ log, timeoutMs: 25_000 }, async () => {
  stopping.abort();
  health.close();
  await work;
  await database.close();
});

log.info(
  { signature: key ? 'on' : 'not configured', archive: archive ? 'on' : 'not configured' },
  'signer started',
);
