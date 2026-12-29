import { parseEnv } from '@platform/contracts';
import { integrationSettings } from '@platform/integrations';
import { createPrivateKey } from 'node:crypto';
import { z } from 'zod';
import { modelPrices } from './prices.ts';

const optionalKey = z
  .string()
  .optional()
  .transform((value) => value || undefined);

const signingKey = optionalKey.transform((value, context) => {
  if (!value) return undefined;
  try {
    const key = createPrivateKey({
      key: Buffer.from(value, 'base64'),
      format: 'der',
      type: 'pkcs8',
    });
    if (key.asymmetricKeyType === 'ed25519') return key;
  } catch {
    // Said below, without the reason, which could quote the key.
  }
  context.addIssue({ code: 'custom', message: 'must be an Ed25519 key, PKCS 8, DER, in base64' });
  return z.NEVER;
});

const schema = z.object({
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error', 'silent']).default('info'),
  /** Health checks only. */
  WORKER_HOST: z.string().default('127.0.0.1'),
  WORKER_PORT: z.coerce.number().int().min(0).max(65_535).default(4001),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  DATABASE_POOL_SIZE: z.coerce.number().int().min(1).max(100).default(10),
  REDIS_URL: z.url({ protocol: /^rediss?$/ }),
  SMTP_URL: z.url({ protocol: /^smtps?$/ }),
  MAIL_FROM: z.string().min(3),
  ...integrationSettings,
  /** Which build this is, recorded with each run. The deployment sets it. */
  RELEASE: z.string().min(1).max(100).default('development'),
  /** Ids of the agents whose runs this process takes, separated by commas. Empty: all of them. */
  WORKER_AGENTS: z
    .string()
    .default('')
    .transform((text) => text.split(',').flatMap((id) => id.trim() || [])),
  /** Runs of each agent that this process works on at once. */
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(100).default(2),
  /** How long a dead worker keeps its runs before another takes them. */
  WORKER_LEASE_MS: z.coerce.number().int().min(1_000).default(30_000),
  /** Without a provider's key, runs that ask for its models fail with MODEL_UNAVAILABLE. */
  ANTHROPIC_API_KEY: optionalKey,
  OPENAI_API_KEY: optionalKey,
  OPENROUTER_API_KEY: optionalKey,
  /** Free, for trying out and evaluations. NVIDIA does not allow it for a live product. */
  NVIDIA_API_KEY: optionalKey,
  /** Its free plan has few requests a day, and Google may use what is sent. */
  GEMINI_API_KEY: optionalKey,
  /** Models that `prices.ts` does not list. One without a price is not called. */
  MODEL_PRICES: modelPrices,
  /** Without it, Deep Research stops at its first search with NOT_CONFIGURED. */
  TAVILY_API_KEY: optionalKey,
  /** Without it, Software Engineering stops at its first step with NOT_CONFIGURED. */
  E2B_API_KEY: optionalKey,
  /** Signs the seals of the audit log. Only the worker has it. */
  AUDIT_SIGNING_KEY: signingKey,
  /** `required` stops the start without a bucket. Without copies, whoever runs the database can rewrite the log. */
  AUDIT_ARCHIVE: z.enum(['required', 'off']).default('off'),
  /** Address of a bucket with object lock, for copies of the audit log. */
  AUDIT_ARCHIVE_URL: optionalKey.refine(
    (value) => value === undefined || /^https:\/\/[^/]/.test(value),
    'must begin with https://',
  ),
  AUDIT_ARCHIVE_REGION: z.string().default('us-east-1'),
  AUDIT_ARCHIVE_ACCESS_KEY_ID: optionalKey,
  AUDIT_ARCHIVE_SECRET_ACCESS_KEY: optionalKey,
  /** Until then nobody can delete a copy, the owner of the bucket included. */
  AUDIT_ARCHIVE_DAYS: z.coerce.number().int().min(1).max(36_500).default(365),
});

/** Half a setup would look like protection, so it stops the start. */
export function archiveSettings(config: Config) {
  const {
    AUDIT_ARCHIVE_URL: url,
    AUDIT_ARCHIVE_ACCESS_KEY_ID: accessKeyId,
    AUDIT_ARCHIVE_SECRET_ACCESS_KEY: secretAccessKey,
  } = config;
  if (!url && !accessKeyId && !secretAccessKey) {
    if (config.AUDIT_ARCHIVE === 'off') return undefined;
    throw new Error(
      'Set AUDIT_ARCHIVE_URL, or AUDIT_ARCHIVE=off to do without copies of the audit log',
    );
  }
  if (!url || !accessKeyId || !secretAccessKey || !config.AUDIT_SIGNING_KEY) {
    throw new Error(
      'Copies of the audit log need AUDIT_SIGNING_KEY, AUDIT_ARCHIVE_URL, AUDIT_ARCHIVE_ACCESS_KEY_ID and AUDIT_ARCHIVE_SECRET_ACCESS_KEY',
    );
  }
  return {
    url,
    accessKeyId,
    secretAccessKey,
    region: config.AUDIT_ARCHIVE_REGION,
    days: config.AUDIT_ARCHIVE_DAYS,
  };
}

/** The agents to run. A name that no agent has stops the start, or its runs would wait forever. */
export function chooseAgents(wanted: string[], known: string[]): string[] {
  const unknown = wanted.filter((id) => !known.includes(id));
  if (unknown.length) {
    throw new Error(
      `WORKER_AGENTS names no agent: ${unknown.join(', ')}. Known: ${known.join(', ')}`,
    );
  }
  return wanted.length ? [...new Set(wanted)] : known;
}

export type Config = z.output<typeof schema>;
export const loadConfig = (env: Record<string, string | undefined>): Config =>
  parseEnv(schema, env);
