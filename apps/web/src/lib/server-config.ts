/** Read when a request arrives, so one image serves every environment. */
export function apiOrigin(): string {
  const value = process.env.API_ORIGIN;
  if (!value) throw new Error('API_ORIGIN is not set');
  const url = new URL(value);
  // Without "https://", "host:443" counts as an address of the kind "host:", whose origin is "null".
  if (!/^https?:$/.test(url.protocol)) throw new Error('API_ORIGIN must start with https://');
  return url.origin;
}
