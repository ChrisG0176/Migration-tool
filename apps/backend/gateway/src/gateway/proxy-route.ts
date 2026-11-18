// ProWinTech Migration Suite — gateway — proxy path mapping (ADR-010, ADR-003)
import { DEFAULT_SERVICE_PORTS, GATEWAY_SERVICE_NAME } from '@pwt-ms/internal-auth';

/** Services reachable through `/proxy/<service>/...` (the gateway itself is not). */
export const SERVICE_PORTS: Readonly<Record<string, number>> = Object.freeze(
  Object.fromEntries(
    Object.entries(DEFAULT_SERVICE_PORTS).filter(([name]) => name !== GATEWAY_SERVICE_NAME),
  ),
);

/**
 * Unauthenticated paths, relative to the service (`/proxy/<svc>/health`).
 * Matched EXACTLY (optionally with a trailing slash) on the normalised path
 * and forwarded UNPREFIXED, because health/metrics are mounted at the root
 * of every service (packages/health, packages/metrics; migration-center
 * excludes them from its global prefix).
 */
export const PUBLIC_PROXY_PATHS: readonly string[] = ['/health', '/metrics'];

/** First path segment (after the service) that is never proxied (ADR-003). */
export const INTERNAL_PATH_SEGMENT = 'internal';

export type ProxyRoute =
  | { ok: true; service: string; port: number; forwardPath: string; isPublic: boolean }
  | { ok: false; status: 400 | 404; error: string };

/**
 * Maps a gateway request path to the downstream path (ADR-010):
 *   /proxy/<service>/<rest>  ->  /<service>/<rest>
 *   /proxy/<service>/health  ->  /health   (public, unprefixed)
 *
 * Rejects:
 *   - unknown services (404)
 *   - `/proxy/<service>/internal[/...]` in any spelling - case, percent
 *     encoding, dot segments, duplicate slashes (404)
 *   - paths that normalise outside `/<service>` (e.g. `..` traversal) (400)
 *
 * `requestPath` is Express' `req.path` (raw, percent-encoded, no query).
 * The returned `forwardPath` is already WHATWG-normalised, i.e. exactly what
 * the HTTP client will put on the wire, so the checks above apply to what the
 * service actually receives.
 */
export function resolveProxyRoute(service: string, requestPath: string): ProxyRoute {
  if (!Object.prototype.hasOwnProperty.call(SERVICE_PORTS, service)) {
    return { ok: false, status: 404, error: 'Unknown service: ' + service };
  }
  const port = SERVICE_PORTS[service];

  // Strip the first two segments (`/proxy/<service>`), whatever their exact
  // spelling (Express routing is case-insensitive and decodes :service).
  const match = /^\/[^/]+\/[^/]+(\/.*)?$/.exec(requestPath);
  const rest = match?.[1] ?? '';

  let normalised: string;
  try {
    normalised = new URL(`/${service}${rest}`, 'http://upstream.invalid').pathname;
  } catch {
    return { ok: false, status: 400, error: 'Invalid proxy path' };
  }

  const servicePrefix = `/${service}`;
  if (normalised !== servicePrefix && !normalised.startsWith(servicePrefix + '/')) {
    return { ok: false, status: 400, error: 'Invalid proxy path' };
  }
  const servicePath = normalised.slice(servicePrefix.length) || '/';

  let decoded: string;
  try {
    decoded = decodeURIComponent(servicePath);
  } catch {
    return { ok: false, status: 400, error: 'Invalid proxy path' };
  }
  // Conservative: check the decoded path and the decoded path re-normalised
  // (catches `..%2finternal`), even though Express would not route those.
  let decodedNormalised = decoded;
  try {
    decodedNormalised = new URL(decoded, 'http://upstream.invalid').pathname;
  } catch {
    /* keep decoded */
  }
  const isInternal = [decoded, decodedNormalised].some(
    (p) => p.split(/[/\\]+/).filter(Boolean)[0]?.trim().toLowerCase() === INTERNAL_PATH_SEGMENT,
  );
  if (isInternal) {
    return { ok: false, status: 404, error: 'Not Found' };
  }

  const publicPath = PUBLIC_PROXY_PATHS.find((p) => servicePath === p || servicePath === p + '/');
  if (publicPath) {
    return { ok: true, service, port, forwardPath: publicPath, isPublic: true };
  }

  return { ok: true, service, port, forwardPath: normalised, isPublic: false };
}

/** Raw query string (`?a=1&b=2`, or `''`) exactly as the client sent it. */
export function rawQueryString(originalUrl: string | undefined): string {
  if (!originalUrl) return '';
  const idx = originalUrl.indexOf('?');
  return idx >= 0 ? originalUrl.slice(idx) : '';
}
