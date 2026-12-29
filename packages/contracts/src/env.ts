import { z } from 'zod';

/** Reads environment variables. Reports which are wrong, never their values. */
export function parseEnv<T extends z.ZodType>(
  schema: T,
  env: Record<string, string | undefined>,
): z.output<T> {
  const result = schema.safeParse(env);
  if (result.success) return result.data;
  const problems = result.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`);
  throw new Error(`Invalid configuration:\n${problems.join('\n')}`);
}

/** Compose passes a setting that nobody made as an empty text. */
export const optionalKey = z
  .string()
  .optional()
  .transform((value) => value || undefined);
