#!/usr/bin/env bash
# Keycloak bootstrap: wait for Keycloak to be ready, verify realm import, and
# print a test token for local development.
#
# Usage:
#   ./scripts/keycloak-bootstrap.sh
#
# Environment variables (defaults match docker-compose.services.yml):
#   KC_HOST              Keycloak host (default: localhost)
#   KC_PORT              Keycloak HTTP port (default: 8080)
#   KC_ADMIN             Admin username (default: admin)
#   KC_ADMIN_PASSWORD    Admin password (default: admin)
#   KC_REALM             Realm name (default: pwt-migration)
set -euo pipefail

KC_HOST="${KC_HOST:-localhost}"
KC_PORT="${KC_PORT:-8080}"
KC_ADMIN="${KC_ADMIN:-admin}"
KC_ADMIN_PASSWORD="${KC_ADMIN_PASSWORD:-admin}"
KC_REALM="${KC_REALM:-pwt-migration}"
KC_BASE="http://${KC_HOST}:${KC_PORT}"

# ── helpers ────────────────────────────────────────────────────────────────────
log()  { echo "[keycloak-bootstrap] $*"; }
fail() { echo "[keycloak-bootstrap] ERROR: $*" >&2; exit 1; }

wait_for_keycloak() {
  log "Waiting for Keycloak at ${KC_BASE} ..."
  local attempts=0
  until curl -sf "${KC_BASE}/health/ready" > /dev/null 2>&1; do
    attempts=$((attempts + 1))
    if [ "$attempts" -ge 60 ]; then
      fail "Keycloak did not become ready within 120 s"
    fi
    sleep 2
  done
  log "Keycloak is ready."
}

get_admin_token() {
  curl -sf \
    -d "client_id=admin-cli" \
    -d "username=${KC_ADMIN}" \
    -d "password=${KC_ADMIN_PASSWORD}" \
    -d "grant_type=password" \
    "${KC_BASE}/realms/master/protocol/openid-connect/token" \
    | grep -o '"access_token":"[^"]*"' | cut -d'"' -f4
}

# ── main ───────────────────────────────────────────────────────────────────────
wait_for_keycloak

log "Obtaining admin token..."
ADMIN_TOKEN="$(get_admin_token)"
[ -n "$ADMIN_TOKEN" ] || fail "Could not obtain admin token from Keycloak"

# ── Verify realm exists ────────────────────────────────────────────────────────
log "Checking realm '${KC_REALM}' ..."
REALM_STATUS=$(curl -sf -o /dev/null -w "%{http_code}" \
  -H "Authorization: Bearer ${ADMIN_TOKEN}" \
  "${KC_BASE}/admin/realms/${KC_REALM}" || echo "000")

if [ "$REALM_STATUS" = "200" ]; then
  log "Realm '${KC_REALM}' exists."
else
  log "Realm '${KC_REALM}' not found (HTTP ${REALM_STATUS}). It should have been auto-imported via --import-realm."
  log "To manually import, run:"
  log "  docker exec <keycloak-container> /opt/keycloak/bin/kc.sh import --file /opt/keycloak/data/import/realm-export.json"
  fail "Realm import failed — check Keycloak startup logs."
fi

# ── Print realm roles ──────────────────────────────────────────────────────────
log "Realm roles:"
curl -sf \
  -H "Authorization: Bearer ${ADMIN_TOKEN}" \
  "${KC_BASE}/admin/realms/${KC_REALM}/roles" \
  | grep -o '"name":"[^"]*"' | cut -d'"' -f4 | while read -r role; do
    echo "  - ${role}"
  done

# ── Print users ────────────────────────────────────────────────────────────────
log "Users:"
curl -sf \
  -H "Authorization: Bearer ${ADMIN_TOKEN}" \
  "${KC_BASE}/admin/realms/${KC_REALM}/users" \
  | grep -o '"username":"[^"]*"' | cut -d'"' -f4 | while read -r user; do
    echo "  - ${user}"
  done

# ── Fetch a test token for admin user ─────────────────────────────────────────
log "Fetching test access token (admin@pwt-migration.local)..."
TEST_TOKEN_RESPONSE=$(curl -sf \
  -d "client_id=pwt-migration-web" \
  -d "username=admin@pwt-migration.local" \
  -d "password=Admin@ProWinTech1" \
  -d "grant_type=password" \
  "${KC_BASE}/realms/${KC_REALM}/protocol/openid-connect/token" 2>&1 || echo "FAILED")

if echo "$TEST_TOKEN_RESPONSE" | grep -q "access_token"; then
  TEST_TOKEN=$(echo "$TEST_TOKEN_RESPONSE" | grep -o '"access_token":"[^"]*"' | cut -d'"' -f4)
  log "Test token obtained (first 60 chars): ${TEST_TOKEN:0:60}..."
  log ""
  log "To validate against the API gateway:"
  log "  curl -H 'Authorization: Bearer \$TOKEN' http://localhost:3100/health"
else
  log "WARNING: Could not fetch test token. directAccessGrantsEnabled may be disabled."
  log "Response: $TEST_TOKEN_RESPONSE"
fi

log ""
log "Bootstrap complete."
log ""
log "Seed credentials (development only — do not use in production):"
log "  admin@pwt-migration.local    / Admin@ProWinTech1    [role: admin]"
log "  engineer@pwt-migration.local / Engineer@ProWinTech1 [role: engineer]"
log "  viewer@pwt-migration.local   / Viewer@ProWinTech1   [role: viewer]"
log ""
log "Keycloak Admin UI: http://${KC_HOST}:${KC_PORT}  (${KC_ADMIN} / ${KC_ADMIN_PASSWORD})"
log "JWKS endpoint:     http://${KC_HOST}:${KC_PORT}/realms/${KC_REALM}/protocol/openid-connect/certs"
log "Issuer:            http://${KC_HOST}:${KC_PORT}/realms/${KC_REALM}"
