import { createAgents } from '@platform/agents';
import { createDatabase, withContext } from '@platform/database';
import {
  createAuditSource,
  createReportSource,
  createCluster,
  createMonitoring,
  createSecretBox,
  loadConnections,
  parseNetworks,
} from '@platform/integrations';
import { createLogger } from '@platform/observability';
import { stopTelemetry } from '@platform/observability/telemetry';
import { sql } from 'drizzle-orm';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { createAuditArchive } from './audit-archive.ts';
import { archiveSettings, chooseAgents, loadConfig } from './config.ts';
import { createSmtpMailer } from './mailer.ts';
import { configuredProviders, createLanguageModel } from './model.ts';
import { createPageReader } from './agents/deep-research/read-page.ts';
import { createOsvAdvisories } from './agents/software-engineering/advisories.ts';
import { createTavilySearch } from './agents/deep-research/search.ts';
import { createE2bSandbox } from './sandbox.ts';
import { startWorker } from './worker.ts';

// Longer than the API's: a step gets this long to finish. A run cut off is recovered elsewhere.
const SHUTDOWN_TIMEOUT_MS = 25_000;
const PROBE_TIMEOUT_MS = 2_000;

const config = loadConfig(process.env);
const log = createLogger(config.LOG_LEVEL);
const database = createDatabase({
  url: config.DATABASE_URL,
  maxConnections: config.DATABASE_POOL_SIZE,
  onIdleError: (err) => log.error({ err }, 'idle database connection failed'),
});
const box = createSecretBox(config.ENCRYPTION_KEYS);
const providers = configuredProviders(config);
const systems: Parameters<typeof createMonitoring>[0] = {
  connections: (context) =>
    withContext(database.db, context, (tx) => loadConnections(tx, box, context.workspaceId)),
  isInternal: parseNetworks(config.INTEGRATION_NETWORKS),
};
const reports = createReportSource(database.db);
const monitoring = createMonitoring(systems);
const sandbox = config.E2B_API_KEY && { sandbox: createE2bSandbox(config.E2B_API_KEY) };
const agents = createAgents({
  'deep-research': {
    readPage: createPageReader(),
    earlierResearch: reports.research,
    ...(config.TAVILY_API_KEY && { search: createTavilySearch(config.TAVILY_API_KEY) }),
  },
  'software-engineering': { advisories: createOsvAdvisories(), ...sandbox },
  'architecture-review': { ...sandbox },
  'incident-response': { monitoring, reports },
  'security-analyst': { monitoring, audit: createAuditSource(database.db), past: reports.reviews },
  devops: { cluster: createCluster(systems), earlierReport: reports.devops },
});
const runs = chooseAgents(config.WORKER_AGENTS, [...agents.keys()]);
const archive = archiveSettings(config);
const worker = startWorker({
  db: database.db,
  redisUrl: config.REDIS_URL,
  agents,
  runs,
  model: createLanguageModel(providers, config.MODEL_PRICES),
  mailer: createSmtpMailer(config.SMTP_URL, config.MAIL_FROM),
  log,
  concurrency: config.WORKER_CONCURRENCY,
  leaseMs: config.WORKER_LEASE_MS,
  release: config.RELEASE,
  connections: { box, isInternal: systems.isInternal },
  ...(config.AUDIT_SIGNING_KEY && {
    audit: {
      key: config.AUDIT_SIGNING_KEY,
      ...(archive && { archive: createAuditArchive(archive) }),
    },
  }),
});

/** `/health/live`: the process runs. Anything else: its dependencies answer too. */
const health = createServer((request, response) => {
  const probe = async () => {
    if (request.url === '/health/live') return;
    const timeout = delay(PROBE_TIMEOUT_MS, undefined, { ref: false }).then(() => {
      throw new Error('Probe timed out');
    });
    const checks = Promise.all([database.db.execute(sql`select 1`), worker.redis.ping()]);
    await Promise.race([checks, timeout]);
  };
  probe().then(
    () => response.writeHead(200).end('ok'),
    (err: unknown) => {
      log.error({ err }, 'not ready');
      response.writeHead(503).end('unavailable');
    },
  );
});
health.listen(config.WORKER_PORT, config.WORKER_HOST);

let stopping = false;
async function shutdown(reason: string, exitCode: number): Promise<void> {
  if (stopping) return;
  stopping = true;
  log.info({ reason }, 'shutting down');
  setTimeout(() => process.exit(1), SHUTDOWN_TIMEOUT_MS).unref();
  health.close();
  await worker.stop();
  await Promise.allSettled([database.close(), stopTelemetry()]);
  process.exit(exitCode);
}
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => void shutdown(signal, 0));
}
process.once('uncaughtException', (err) => {
  log.fatal({ err }, 'uncaught exception');
  void shutdown('uncaughtException', 1);
});

log.info(
  {
    agents: runs,
    modelProviders: [...providers.keys()],
    webSearch: config.TAVILY_API_KEY ? 'tavily' : 'not configured',
    sandbox: config.E2B_API_KEY ? 'e2b' : 'not configured',
    auditSignature: config.AUDIT_SIGNING_KEY ? 'on' : 'not configured',
    auditArchive: archive ? 'on' : 'not configured',
  },
  'worker started',
);
