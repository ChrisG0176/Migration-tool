# Service-to-Service Authentication

**ProWinTech Migration Suite — ADR-003 (internal API), ADR-010 (gateway path mapping)**

Backend services call each other directly over the internal Docker network,
never through the gateway. These calls are authenticated with an HMAC-SHA256
request signature (`@pwt-ms/internal-auth`). Internal routes are never
reachable from outside.

---

## Usage pattern

### 1. Expose an internal route (callee)

Mount internal routes under `/<service>/internal/*` and mark them with
`@InternalRoute()` (on the controller class or a handler):

```typescript
import { InternalRoute, InternalAuthService } from '@pwt-ms/internal-auth';

@InternalRoute()
@Controller('internal/credentials')          // migration-center: global prefix adds /migration-center
export class InternalCredentialsController {
  @Get(':id/secret')
  resolve(@Param('id') id: string, @Req() req: Request) {
    const caller = InternalAuthService.getCaller(req);   // verified caller service, for audit
    ...
  }
}
```

For services without a global prefix, use `@Controller('<service>/internal/...')`.

The service's `AppModule` must import `InternalAuthModule` (all services do
today) as well as `AuthGuardModule`.

What `@InternalRoute()` does:

| Aspect | Behaviour |
|---|---|
| HMAC signature | **Required.** `InternalAuthGuard` is attached to the route by the decorator itself (and also runs globally). Without `InternalAuthModule` the service fails at bootstrap. |
| User JWT | **Not required.** `JwtAuthGuard` verifies the HMAC itself on internal routes instead of a JWT. If no verifier is registered it fails closed (401). A JWT never substitutes for the HMAC. |
| `@Roles` | **Not evaluated.** `RolesGuard` skips only when the request carries the HMAC-verified marker; otherwise 401. |
| `@Public()` | Has no effect. An internal route is never anonymous. |
| Gateway | Requests signed by the gateway (`x-nf-service: gateway`) are rejected, and the gateway returns 404 for `/proxy/<svc>/internal/*` without forwarding. |

### 2. Call an internal route (caller)

Inject `InternalServiceClient` (provided globally by `InternalAuthModule`):

```typescript
constructor(private readonly internal: InternalServiceClient) {}

const secret = await this.internal.get<CredentialSecret>(
  'migration-center',
  `/migration-center/internal/credentials/${id}/secret`,
  { query: { purpose: 'execution' }, timeoutMs: 5_000, requestId },
);
const result = await this.internal.post<Result>('planning', '/planning/internal/plans/x/evaluate', { ... });
```

- `path` is the full path on the target service (including the service segment) and
  starts with `/`. Pass the query string via `options.query`, not in `path`.
- Errors are typed and never contain query, body, headers or secrets:
  `InternalServiceHttpError` (`.status`, `.body`), `InternalServiceTimeoutError`,
  `InternalServiceUnavailableError`, `InternalServiceResponseError` (2xx with invalid JSON).
  All extend `InternalServiceError`.
- Redirects are not followed.

### Configuration

| Variable | Used by | Default |
|---|---|---|
| `PWT_MS_INTERNAL_AUTH_SECRET` | all services (sign + verify) | required |
| `PWT_MS_SERVICE_NAME` | caller identity in `x-nf-service` (also used by logger and audit) | `unknown-service`. Set it in every service. It must not be `gateway`. |
| `PWT_MS_<SERVICE>_INTERNAL_URL` | target base URL. Service name in upper case with `-` → `_`, for example `PWT_MS_MIGRATION_CENTER_INTERNAL_URL` | `http://<service>:<port>` (Docker Compose DNS; ports from `DEFAULT_SERVICE_PORTS`) |
| `PWT_MS_INTERNAL_HTTP_TIMEOUT_MS` | default client timeout | `10000` |
| `PWT_MS_REDIS_URL` | shared nonce store for replay protection | unset → in-process nonce cache |

---

## Signature scheme

Headers: `x-nf-signature` (hex HMAC), `x-nf-timestamp` (epoch ms), `x-nf-service`
(caller), `x-nf-nonce` (16 random bytes, hex).

```
payload   = METHOD \n PATH \n BODY \n TIMESTAMP \n NONCE \n SERVICE
signature = HMAC-SHA256(PWT_MS_INTERNAL_AUTH_SECRET, payload)
```

Both sides use the same canonical inputs (`internal-auth.canonical.ts`):

- **PATH** is the request target exactly as sent: the pathname **including the query
  string**. Server side this is Express `req.originalUrl`, which includes any global
  prefix. Client side it is `url.pathname + url.search` of the URL that is actually
  requested.
- **BODY**: `''` for no body, `null` or `{}` (Express sets `req.body = {}` on a GET).
  Otherwise `JSON.stringify(body)`. The client signs the body after a JSON round
  trip, so it matches what the server re-serialises from the parsed body.

Verification (`InternalAuthService.verifyIncomingRequest`) runs once per request:

1. Reject if any header is missing, the caller is `gateway`, or the timestamp is not
   a plain integer.
2. Reject if the timestamp is in the future or older than 30 s (`SIGNATURE_MAX_AGE_MS`).
3. Recompute the HMAC and compare it with `timingSafeEqual`.
4. Replay protection: the nonce is consumed once with Redis `SET NX PX 30000`. If Redis
   is not configured or unreachable, an in-process nonce cache (up to 10 000 entries)
   is used instead. This still rejects replays to the same instance, but not across
   replicas.
5. On success the request is marked with a non-enumerable `Symbol.for` marker. Clients
   cannot set it. Later guards reuse it, so the nonce is not consumed twice. The
   verified caller is available through `InternalAuthService.getCaller(req)`.

---

## Gateway (ADR-010)

- `/proxy/<service>/<rest>` is forwarded as `/<service>/<rest>`. The service segment is
  kept, and `migration-center` uses `setGlobalPrefix('migration-center', { exclude: health, readiness, metrics })`.
- `/proxy/<service>/health` and `/proxy/<service>/metrics` (exact match) are public and
  forwarded **unprefixed** to `/health` and `/metrics`.
- `/proxy/<service>/internal[/...]` returns 404 and is never forwarded. The check uses the
  normalised and decoded path, so case, `%69nternal`, `..` and `//` variants are covered.
  Paths that normalise outside `/<service>` return 400.
- Client-supplied `x-nf-*` headers are stripped. The gateway sets `x-nf-user-*` from the
  verified JWT and signs the forwarded request as `gateway`. Internal routes reject that
  signature.
- The query string is passed through verbatim.

---

## Threat model

| Threat | Mitigation |
|---|---|
| Request forgery | HMAC with a shared secret |
| Replay within 30 s | Nonce store (Redis; in-process fallback) |
| Stale or future-dated requests | Timestamp window, no future timestamps |
| Tampered path, query or body | All are part of the signed payload |
| External access to internal routes | Gateway 404 on `/internal/*`, and gateway signatures are rejected on internal routes |
| Header spoofing via the gateway | Gateway strips client `x-nf-*` headers |
| Forgetting enforcement | The decorator attaches the guard. JwtAuthGuard and RolesGuard fail closed. Bootstrap fails without `InternalAuthModule`. |
| Timing oracle | `timingSafeEqual` |

**Known limits:**
- There is one shared secret, so any service can claim any caller name. Per-service keys
  or mTLS are future work.
- The in-process nonce fallback does not cover replays across replicas while Redis is down.
- Clock skew between hosts above 0 ms in the future direction is rejected (single-host
  Compose today).

---

## Files

| Path | Purpose |
|---|---|
| `packages/internal-auth/src/internal-auth.service.ts` | sign, verify, `verifyIncomingRequest`, nonce store |
| `packages/internal-auth/src/internal-auth.canonical.ts` | canonical path and body |
| `packages/internal-auth/src/internal-auth.guard.ts` | `InternalAuthGuard` |
| `packages/internal-auth/src/internal-auth.decorator.ts` | `@InternalRoute()` (metadata and guard) |
| `packages/internal-auth/src/internal-service.client.ts` | `InternalServiceClient` and typed errors |
| `packages/auth-guard/src/guards/jwt-auth.guard.ts`, `roles.guard.ts` | internal-route handling (HMAC instead of JWT, roles skipped) |
| `apps/backend/gateway/src/gateway/proxy-route.ts` | path mapping, public paths, internal rejection |
| `packages/internal-auth/src/__tests__/internal-route.integration.spec.ts` | real HTTP round trip: client, decorator and all guards |
