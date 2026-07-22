# AUTH_COMPLETION_REPORT — ProWinTech Migration Suite

**Generated:** 2026-07-11  
**Scope:** Complete frontend + backend authentication lifecycle  
**Constraint:** Preserve existing Keycloak + gateway + `@pwt-ms/auth-guard` architecture

---

## 1. Audit Summary

| Layer | Maturity | Blocker? |
|-------|----------|----------|
| Gateway JWT validation | ✅ Production-ready | No |
| Auth microservice | ⚠️ Guard gaps | Minor |
| Internal HMAC (package) | ✅ Implemented | Not enforced |
| Frontend auth flow | ❌ ~15% complete | **Yes — P0** |

**Root cause:** Middleware expects `nf_access_token` cookie and OIDC callback routes that do not exist. API client sends no credentials. Gateway correctly returns 401.

---

## 2. Backend — Verified State

### Gateway (`apps/backend/gateway`)

| Capability | Status | File |
|------------|--------|------|
| JWKS client (cached 10 min) | ✅ | `gateway.service.ts` L32-42 |
| RS256 verify + issuer/audience | ✅ | L45-78 |
| Bearer required on proxy | ✅ | L91-96 |
| User headers to upstream | ✅ | `x-nf-user-id`, `x-nf-user-email`, `x-nf-user-roles` L99-102 |
| HMAC sign outbound | ✅ | L113+ |
| Public paths `/health`, `/metrics` | ✅ | L19, L89 |
| Graceful shutdown | ✅ | `main.ts` L58 `enableShutdownHooks()` |
| Helmet + CORS | ✅ | `main.ts` L17-40 |

### Auth service (`apps/backend/auth`)

| Endpoint | Issue |
|----------|-------|
| `POST /auth/validate` | Requires JWT to validate JWT (needs `@Public()`) |
| `GET /auth/health` | JWT-protected (use `@pwt-ms/health` `/health` instead) |
| `GET /auth/users`, role PATCH | No `@Roles('admin')` enforcement |

### `@pwt-ms/auth-guard`

- Package complete: `JwtAuthGuard`, `RolesGuard`, `@Public()`, `@Roles()`, `@CurrentUser()`
- Global guard registered in 19 services
- **Usage gap:** No `@Public()` on service-specific routes like `/discovery/health`
- **Usage gap:** `@Roles()` never applied

### `@pwt-ms/internal-auth`

- HMAC-SHA256 with 30s replay window, timing-safe compare — **production acceptable** for internal Docker network
- Documented limitation: no nonce store (30s replay window risk) — see `docs/service-to-service-auth.md` L63
- **Gap:** `@InternalRoute()` has **zero usages** in backend; HMAC never verified downstream

---

## 3. Frontend — Verified State

### Missing (all P0)

| Item | Expected location | Status |
|------|-------------------|--------|
| `/auth/callback` page | `src/app/[locale]/auth/callback/page.tsx` | ❌ Missing |
| `/api/auth/token` route handler | `src/app/api/auth/token/route.ts` | ❌ Missing |
| `/api/auth/refresh` route handler | `src/app/api/auth/refresh/route.ts` | ❌ Missing |
| `/api/auth/logout` route handler | `src/app/api/auth/logout/route.ts` | ❌ Missing |
| Token cookie writer | Server-side httpOnly cookie | ❌ Missing |
| API Bearer injection | `lib/api-client.ts` | ❌ Missing |
| Session provider / auth context | `lib/auth/` or `providers/` | ❌ Missing |
| Logout UI | TopBar | ❌ Missing |
| WebSocket auth | `lib/hooks/useSocket.ts` | ❌ Missing |
| Keycloak npm dependency | `package.json` | ❌ Not required if using server-side token exchange |

### Partial

| Item | Status |
|------|--------|
| Middleware redirect to Keycloak | ✅ `middleware.ts` L21-43 |
| Public path list | ✅ L7 |
| JWT expiry check (client-side) | ✅ L12-18 |

### Environment bug

| File | Variables |
|------|-----------|
| `middleware.ts` | `NEXT_PUBLIC_KEYCLOAK_URL`, `_REALM`, `_CLIENT_ID` |
| `docker-compose.yml` | `NEXT_PUBLIC_KEYCLOAK_URL` ✅ |
| `docker-compose.prod.yml` | `NEXT_PUBLIC_KC_URL`, `_KC_REALM`, `_KC_CLIENT_ID` ❌ mismatch |

---

## 4. Recommended Auth Architecture (Preserve Existing Patterns)

Use **BFF (Backend-for-Frontend) token exchange** via Next.js Route Handlers — avoids exposing client secret in browser and matches existing cookie-based middleware.

```
1. User hits protected page
2. middleware.ts → redirect to Keycloak authorize URL
3. Keycloak → redirect to /{locale}/auth/callback?code=...
4. Callback page POSTs code to /api/auth/token
5. Route handler exchanges code at Keycloak token endpoint (server-side)
6. Sets httpOnly Secure cookies: nf_access_token, nf_refresh_token
7. api-client.ts reads token via /api/auth/session or attaches from cookie in middleware-proxied requests
8. All API calls include Authorization: Bearer {access_token}
9. Before expiry: /api/auth/refresh using refresh_token
10. Logout: /api/auth/logout clears cookies + Keycloak end_session_endpoint
```

### Token storage rules

| Token | Storage | Reason |
|-------|---------|--------|
| Access token | httpOnly cookie `nf_access_token` | XSS protection |
| Refresh token | httpOnly cookie `nf_refresh_token` | Never in localStorage |
| ID token claims | Optional session cookie or memory | Display only |

**Do not** store tokens in `localStorage` (ThemeSwitcher pattern is fine for theme only).

---

## 5. Implementation Checklist

### Sprint 1 — Auth (estimated 3-5 days)

#### Frontend files to create/modify

| # | File | Action |
|---|------|--------|
| 1 | `apps/frontend/web/src/app/api/auth/token/route.ts` | **Create** — code exchange, set cookies |
| 2 | `apps/frontend/web/src/app/api/auth/refresh/route.ts` | **Create** — refresh token rotation |
| 3 | `apps/frontend/web/src/app/api/auth/logout/route.ts` | **Create** — clear cookies + KC logout |
| 4 | `apps/frontend/web/src/app/api/auth/session/route.ts` | **Create** — return user claims for UI |
| 5 | `apps/frontend/web/src/app/[locale]/auth/callback/page.tsx` | **Create** — handle code, call /api/auth/token |
| 6 | `apps/frontend/web/src/lib/api-client.ts` | **Modify** — attach Bearer from cookie or session endpoint |
| 7 | `apps/frontend/web/src/lib/auth/session.ts` | **Create** — getAccessToken helper |
| 8 | `apps/frontend/web/src/middleware.ts` | **Modify** — align env vars, handle refresh redirect |
| 9 | `apps/frontend/web/src/components/layout/TopBar.tsx` | **Modify** — user name, logout button |
| 10 | `apps/frontend/web/src/lib/hooks/useSocket.ts` | **Modify** — pass auth token in handshake |
| 11 | `docker-compose.prod.yml` | **Modify** — align to `NEXT_PUBLIC_KEYCLOAK_*` OR update middleware to read both |
| 12 | `.env.example` | **Modify** — document all auth env vars |

#### Backend files to modify

| # | File | Action |
|---|------|--------|
| 1 | `apps/backend/auth/src/auth/auth.controller.ts` | Add `@Public()` to validate + health |
| 2 | `apps/backend/auth/src/auth/auth.controller.ts` | Add `@Roles('admin')` to user management |
| 3 | Service controllers | Add `@Public()` to `/{service}/health` OR rely on gateway public path bypass |

#### Tests to add

| Test | Location |
|------|----------|
| Token exchange route handler | `apps/frontend/web/src/app/api/auth/__tests__/token.test.ts` |
| api-client Bearer injection | `apps/frontend/web/src/lib/__tests__/api-client.test.ts` |
| Auth validate @Public | `apps/backend/auth/test/auth.controller.spec.ts` (extend) |
| E2E login flow | `test/e2e/auth-flow.e2e-spec.ts` (extend existing Keycloak helper) |

#### Validation commands

```bash
npm run lint
cd apps/frontend/web && npx tsc --noEmit
npm run test -w @pwt-ms/auth
npm run test:e2e -- --testPathPattern=auth
```

---

## 6. Backend Hardening (Post-Auth, Sprint 4)

| Item | Approach |
|------|----------|
| HMAC enforcement | Add `@InternalRoute()` to internal-only endpoints OR document gateway-only trust model |
| Redis nonce store | Optional env `PWT_MS_INTERNAL_AUTH_NONCE_STORE=redis` |
| Per-service keys | Roadmap item — `PWT_MS_INTERNAL_AUTH_SECRET_{SERVICE}` |
| CSRF | SameSite=Strict cookies + state param on OIDC redirect |

---

## 7. Success Criteria

- [ ] User can log in via Keycloak and reach dashboard without manual token injection
- [ ] All `api.get/post` calls succeed through gateway with valid JWT
- [ ] Expired session triggers refresh or re-login
- [ ] Logout clears session and redirects to Keycloak logout
- [ ] WebSocket connections authenticate
- [ ] Prod docker-compose env vars match middleware
- [ ] E2E auth flow test passes in CI

---

## 8. Out of Scope (Do Not Change)

- Replace Keycloak with another IdP
- Move JWT validation out of gateway
- Introduce NextAuth.js (unless team decides — current BFF pattern is sufficient)
- Enable mTLS (long-term roadmap only)
