/** Read when a request arrives, so one image serves every environment. */
export function apiOrigin(): string {
  const value = process.env.API_ORIGIN;
  if (!value) throw new Error('API_ORIGIN is not set');
  return new URL(value).origin;
}
