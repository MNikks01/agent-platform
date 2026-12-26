import { createHash } from 'node:crypto';

/**
 * The value as Postgres will store it. Postgres refuses NUL characters and broken surrogate pairs,
 * and text fetched by tools or written by models can contain both.
 */
export function storable<T>(value: T): T {
  const text = JSON.stringify(value, (_key, inner: unknown) =>
    typeof inner === 'string' ? inner.replaceAll('\0', '').toWellFormed() : inner,
  ) as string | undefined;
  return (text === undefined ? null : JSON.parse(text)) as T;
}

/** JSON with sorted keys, so equal values always give equal text. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, inner: unknown) =>
    inner && typeof inner === 'object' && !Array.isArray(inner)
      ? Object.fromEntries(Object.entries(inner).sort(([a], [b]) => (a < b ? -1 : 1)))
      : inner,
  );
}

export const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

/** Identifies one operation exactly. Any change to the tool or a parameter changes it. */
export const operationHash = (tool: { name: string; version: string }, parameters: unknown) =>
  sha256(canonicalJson([tool.name, tool.version, parameters]));
