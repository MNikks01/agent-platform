import { optionalKey, parseEnv } from '@platform/contracts';
import { integrationSettings } from '@platform/integrations';
import { z } from 'zod';
import { modelPrices } from './prices.ts';

const settings = z.object({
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
  /**
   * One sandbox service, E2B or Vercel. Without it, Software Engineering and Architecture Review stop at
   * their first step with NOT_CONFIGURED.
   */
  E2B_API_KEY: optionalKey,
  VERCEL_SANDBOX_TOKEN: optionalKey,
  VERCEL_SANDBOX_TEAM_ID: optionalKey,
  VERCEL_SANDBOX_PROJECT_ID: optionalKey,
});
const schema = settings.superRefine((config, context) => {
  const vercel = [
    'VERCEL_SANDBOX_TOKEN',
    'VERCEL_SANDBOX_TEAM_ID',
    'VERCEL_SANDBOX_PROJECT_ID',
  ] as const;
  const missing = vercel.filter((name) => !config[name]);
  if (missing.length === vercel.length) return;
  for (const name of missing) {
    context.addIssue({ code: 'custom', path: [name], message: 'Vercel Sandbox needs it too' });
  }
  if (config.E2B_API_KEY) {
    context.addIssue({
      code: 'custom',
      path: ['E2B_API_KEY'],
      message: 'Set up one sandbox service, not two',
    });
  }
});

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
