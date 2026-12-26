/**
 * Makes a request URL safe for logs and traces. Auth links carry one-time tokens in the query
 * string and in the reset-password path.
 */
export function redactUrl(url: string): string {
  return url.replace(/[?#].*$/s, '').replace(/(\/reset-password\/)[^/]+/, '$1[redacted]');
}
