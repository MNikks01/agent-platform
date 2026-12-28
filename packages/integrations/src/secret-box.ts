import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

const CIPHER = 'aes-256-gcm';
const IV_BYTES = 12;
const TAG_BYTES = 16;

export interface SecretBox {
  seal: (secret: string, context: string) => string;
  open: (sealed: string, context: string) => string;
  /** Whether the newest key sealed it, so that the others are not needed for it. */
  isCurrent: (sealed: string) => boolean;
}

/**
 * Encrypts stored credentials. `context` says what a secret belongs to; it is not stored, but the
 * secret opens only with the same one, so a sealed value copied to another row is useless.
 *
 * `keys` holds base64 keys of 32 bytes, separated by commas. The first one seals and all of them
 * open, so a key is replaced by putting the new one in front.
 */
export function createSecretBox(keys: string): SecretBox {
  const ring = keys.split(',').map((text) => {
    const key = Buffer.from(text.trim(), 'base64');
    if (key.length !== 32) throw new Error('An encryption key must be 32 bytes in base64');
    return { id: createHash('sha256').update(key).digest('hex').slice(0, 8), key };
  });
  return {
    isCurrent: (sealed) => sealed.startsWith(`${ring[0]!.id}.`),
    seal(secret, context) {
      const { id, key } = ring[0]!;
      const iv = randomBytes(IV_BYTES);
      const cipher = createCipheriv(CIPHER, key, iv).setAAD(Buffer.from(context));
      const text = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
      return `${id}.${Buffer.concat([iv, cipher.getAuthTag(), text]).toString('base64')}`;
    },
    open(sealed, context) {
      const [id, body = ''] = sealed.split('.');
      const entry = ring.find((candidate) => candidate.id === id);
      if (!entry) throw new Error('This secret was sealed with a key that is no longer configured');
      const bytes = Buffer.from(body, 'base64');
      const decipher = createDecipheriv(CIPHER, entry.key, bytes.subarray(0, IV_BYTES), {
        authTagLength: TAG_BYTES,
      })
        .setAAD(Buffer.from(context))
        .setAuthTag(bytes.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
      const text = decipher.update(bytes.subarray(IV_BYTES + TAG_BYTES));
      return Buffer.concat([text, decipher.final()]).toString('utf8');
    },
  };
}
