export const INTERNAL_HEADER_SIGNATURE = 'x-nf-signature';
export const INTERNAL_HEADER_TIMESTAMP = 'x-nf-timestamp';
export const INTERNAL_HEADER_SERVICE = 'x-nf-service';
export const INTERNAL_HEADER_NONCE = 'x-nf-nonce';
export const SIGNATURE_MAX_AGE_MS = 30_000;

/**
 * Route metadata key set by `@InternalRoute()`.
 *
 * MIRRORED in `@pwt-ms/auth-guard` (constants.ts, INTERNAL_ROUTE_KEY) so that
 * JwtAuthGuard/RolesGuard can recognise internal routes without a package
 * dependency. `internal-route.integration.spec.ts` asserts both values match.
 */
export const IS_INTERNAL_ROUTE_KEY = 'isInternalRoute';

/**
 * DI token under which InternalAuthModule exposes the HMAC request verifier
 * (`InternalAuthService.verifyIncomingRequest`). JwtAuthGuard injects it
 * (optionally) by this string token. MIRRORED in `@pwt-ms/auth-guard`.
 */
export const INTERNAL_REQUEST_VERIFIER = 'PWT_MS_INTERNAL_REQUEST_VERIFIER';

/**
 * Non-enumerable marker set on the request object once its HMAC signature
 * has been verified. Lets several guards share one verification (the nonce
 * can only be consumed once). It is a registered Symbol, so it can never be
 * supplied by a client through headers, query or body.
 */
export const INTERNAL_AUTH_VERIFIED = Symbol.for('pwt-ms.internal-auth.verified');

/** Non-enumerable property holding the verified caller service name. */
export const INTERNAL_AUTH_CALLER = Symbol.for('pwt-ms.internal-auth.caller');

/**
 * The gateway signs every request it proxies. Internal routes must never be
 * reachable through the gateway (ADR-003), so a gateway-signed request is
 * rejected on an internal route even when the signature is valid.
 */
export const GATEWAY_SERVICE_NAME = 'gateway';

/** Default timeout for InternalServiceClient calls. */
export const INTERNAL_CLIENT_DEFAULT_TIMEOUT_MS = 10_000;

/**
 * Default ports of every backend service (Docker Compose service name ->
 * port). Single source of truth, also used by the gateway proxy.
 */
export const DEFAULT_SERVICE_PORTS: Readonly<Record<string, number>> = Object.freeze({
  gateway: 3100,
  discovery: 3101,
  topology: 3102,
  migration: 3103,
  dns: 3104,
  'ad-migration': 3105,
  'vm-migration': 3106,
  'cloud-migration': 3107,
  'install-wizard': 3108,
  'ai-runbook': 3109,
  troubleshoot: 3110,
  reports: 3111,
  auth: 3112,
  'hyperv-migration': 3113,
  'standalone-migration': 3114,
  validation: 3115,
  'risk-analysis': 3116,
  dependency: 3117,
  planning: 3118,
  'migration-center': 3119,
});
