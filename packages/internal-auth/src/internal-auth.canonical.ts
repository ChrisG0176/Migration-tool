/**
 * Canonical HMAC inputs shared by the signer (InternalServiceClient, gateway)
 * and the verifier (InternalAuthGuard / JwtAuthGuard via
 * InternalAuthService.verifyIncomingRequest). Both sides MUST use these
 * helpers, otherwise signatures will not match.
 */

/**
 * Canonical body string.
 * - `undefined`, `null` and an empty plain object `{}` all map to `''`
 *   (Express' JSON body parser sets `req.body = {}` for requests without a
 *   JSON body, e.g. every GET).
 * - strings are used as-is.
 * - everything else is `JSON.stringify(body)`. JSON.stringify(JSON.parse(s))
 *   === s for any s produced by JSON.stringify, so the value the server
 *   re-serialises from the parsed body equals what the client sent.
 */
export function canonicalBody(body: unknown): string {
  if (body === undefined || body === null) return '';
  if (typeof body === 'string') return body;
  if (isEmptyPlainObject(body)) return '';
  return JSON.stringify(body) ?? '';
}

/**
 * Canonical path: the request target exactly as sent on the wire, i.e. the
 * pathname INCLUDING the query string (`/svc/internal/x?a=1`).
 * Server side this is Express' `req.originalUrl`; client side it is
 * `url.pathname + url.search` of the WHATWG URL that is actually requested.
 */
export function canonicalPathFromUrl(url: URL): string {
  return url.pathname + url.search;
}

function isEmptyPlainObject(value: unknown): boolean {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value) as unknown;
  if (proto !== Object.prototype && proto !== null) return false;
  return Object.keys(value as Record<string, unknown>).length === 0;
}
