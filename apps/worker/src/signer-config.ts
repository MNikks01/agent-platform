import { optionalKey, parseEnv } from '@platform/contracts';
import { createPrivateKey } from 'node:crypto';
import { z } from 'zod';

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
  SIGNER_HOST: z.string().default('127.0.0.1'),
  SIGNER_PORT: z.coerce.number().int().min(0).max(65_535).default(4002),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  /** Signs the seals of the audit log. Only this process has it. */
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
type SignerConfig = z.output<typeof schema>;
export const loadSignerConfig = (env: Record<string, string | undefined>): SignerConfig =>
  parseEnv(schema, env);

/** Half a setup would look like protection, so it stops the start. */
export function archiveSettings(config: SignerConfig) {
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
