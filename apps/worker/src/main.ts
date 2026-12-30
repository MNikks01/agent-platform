import { createAgents } from '@platform/agents';
import { createDatabase, withContext } from '@platform/database';
import {
  createAuditSource,
  createReportSource,
  createRepositoryAccess,
  createRepositoryChanges,
  createCluster,
  createMemberSessions,
  createClusterChanges,
  createMonitoring,
  createSecretBox,
  loadConnections,
  parseNetworks,
} from '@platform/integrations';
import { createLogger } from '@platform/observability';
import { stopTelemetry } from '@platform/observability/telemetry';
import { sql } from 'drizzle-orm';
import { chooseAgents, loadConfig } from './config.ts';
import { createSmtpMailer } from './mailer.ts';
import { configuredProviders, createLanguageModel } from './model.ts';
import { pricesAreOld } from './prices.ts';
import { createPageReader } from './agents/deep-research/read-page.ts';
import { createOsvAdvisories } from './agents/software-engineering/advisories.ts';
import { createTavilySearch } from './agents/deep-research/search.ts';
import { createE2bSandbox } from './sandbox.ts';
import { createVercelSandbox } from './vercel-sandbox.ts';
import { serveHealth, stopOnSignal } from './process.ts';
import { startWorker } from './worker.ts';

// Longer than the API's: a step gets this long to finish. A run cut off is recovered elsewhere.
const SHUTDOWN_TIMEOUT_MS = 25_000;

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
const access = createRepositoryAccess(systems);
const changes = createRepositoryChanges(systems);
const sandbox = config.E2B_API_KEY
  ? { sandbox: createE2bSandbox(config.E2B_API_KEY) }
  : config.VERCEL_SANDBOX_TOKEN && {
      sandbox: createVercelSandbox({
        token: config.VERCEL_SANDBOX_TOKEN,
        // The configuration has checked that these two came with it.
        teamId: config.VERCEL_SANDBOX_TEAM_ID!,
        projectId: config.VERCEL_SANDBOX_PROJECT_ID!,
      }),
    };
const agents = createAgents({
  'deep-research': {
    readPage: createPageReader(),
    earlierResearch: reports.research,
    ...(config.TAVILY_API_KEY && { search: createTavilySearch(config.TAVILY_API_KEY) }),
  },
  'software-engineering': { advisories: createOsvAdvisories(), access, changes, ...sandbox },
  'architecture-review': { access, ...sandbox },
  'incident-response': { monitoring, reports },
  'security-analyst': {
    monitoring,
    audit: createAuditSource(database.db),
    past: reports.reviews,
    sessions: createMemberSessions(database.db),
  },
  devops: {
    cluster: createCluster(systems),
    changes: createClusterChanges(systems),
    earlierReport: reports.devops,
  },
});
if (pricesAreOld()) {
  log.warn('the prices of models are older than half a year. Compare them, or set MODEL_PRICES');
}
const runs = chooseAgents(config.WORKER_AGENTS, [...agents.keys()]);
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
});

const health = serveHealth({ host: config.WORKER_HOST, port: config.WORKER_PORT, log }, () =>
  Promise.all([database.db.execute(sql`select 1`), worker.redis.ping()]),
);
stopOnSignal({ log, timeoutMs: SHUTDOWN_TIMEOUT_MS }, async () => {
  health.close();
  await worker.stop();
  await Promise.allSettled([database.close(), stopTelemetry()]);
});

log.info(
  {
    agents: runs,
    modelProviders: [...providers.keys()],
    webSearch: config.TAVILY_API_KEY ? 'tavily' : 'not configured',
    sandbox: config.E2B_API_KEY ? 'e2b' : config.VERCEL_SANDBOX_TOKEN ? 'vercel' : 'not configured',
  },
  'worker started',
);
