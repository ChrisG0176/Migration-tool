#!/usr/bin/env bash
# Production user management for the pwt-migration Keycloak realm.
#
# The realm export (infrastructure/keycloak/realm-export.json) used to contain
# three seed users with passwords published in README.md. Production imported
# that file via `--import-realm`, so every deployment had a known admin login.
# The users are no longer in the export, but `--import-realm` never touches a
# realm that already exists - any deployment that started before the fix STILL
# HAS THEM until they are removed with `remove-seed-users` below.
#
# Usage:
#   scripts/keycloak-prod-users.sh check
#       Exit 1 if any of the known seed users exist in the realm.
#   scripts/keycloak-prod-users.sh remove-seed-users
#       Delete the known seed users (if present).
#   scripts/keycloak-prod-users.sh create-user <email> [admin|engineer|viewer]
#       Create a user (default role: admin) with a random one-time password.
#       The password is printed once; Keycloak forces a change at first login.
#
# Environment:
#   KC_URL             Keycloak base URL, e.g. https://auth.example.com  (required)
#   KC_ADMIN           Master-realm admin user  (default: $PWT_MS_KEYCLOAK_ADMIN_USER or admin)
#   KC_ADMIN_PASSWORD  Master-realm admin password (default: $PWT_MS_KEYCLOAK_ADMIN_PASSWORD; required)
#   KC_REALM           Realm name (default: pwt-migration)
set -euo pipefail

KC_URL="${KC_URL:-}"
KC_ADMIN="${KC_ADMIN:-${PWT_MS_KEYCLOAK_ADMIN_USER:-admin}}"
KC_ADMIN_PASSWORD="${KC_ADMIN_PASSWORD:-${PWT_MS_KEYCLOAK_ADMIN_PASSWORD:-}}"
KC_REALM="${KC_REALM:-pwt-migration}"

# Accounts that shipped in the realm export with publicly documented passwords.
SEED_USERS=(
  "admin@pwt-migration.local"
  "engineer@pwt-migration.local"
  "viewer@pwt-migration.local"
)

log()  { echo "[keycloak-prod-users] $*"; }
fail() { echo "[keycloak-prod-users] ERROR: $*" >&2; exit 1; }

usage() {
  sed -n '11,24p' "$0" | sed 's/^# \{0,1\}//'
  exit 2
}

[ $# -ge 1 ] || usage
[ -n "$KC_URL" ] || fail "KC_URL is required (e.g. KC_URL=https://auth.example.com)"
[ -n "$KC_ADMIN_PASSWORD" ] || fail "KC_ADMIN_PASSWORD (or PWT_MS_KEYCLOAK_ADMIN_PASSWORD) is required"
KC_URL="${KC_URL%/}"

json_field() { # first string value of a top-level-ish JSON key on stdin (no jq dependency)
  grep -o "\"$1\"[[:space:]]*:[[:space:]]*\"[^\"]*\"" | head -1 | sed 's/.*"\([^"]*\)"$/\1/'
}

ADMIN_TOKEN=""
admin_login() {
  ADMIN_TOKEN=$(curl -sf \
    --data-urlencode "client_id=admin-cli" \
    --data-urlencode "username=${KC_ADMIN}" \
    --data-urlencode "password=${KC_ADMIN_PASSWORD}" \
    --data-urlencode "grant_type=password" \
    "${KC_URL}/realms/master/protocol/openid-connect/token" \
    | json_field access_token) || true
  [ -n "$ADMIN_TOKEN" ] || fail "Could not log in to ${KC_URL} as master-realm admin '${KC_ADMIN}'"
}

api() { # api <method> <path> [curl args...]
  local method="$1" path="$2"; shift 2
  curl -sf -X "$method" -H "Authorization: Bearer ${ADMIN_TOKEN}" "$@" \
    "${KC_URL}/admin/realms/${KC_REALM}${path}"
}

user_id_of() { # prints the id of an exactly-matching username, or nothing
  local found
  found=$(api GET "/users?username=$1&exact=true") || fail "User lookup for $1 failed"
  echo "$found" | json_field id || true
}

cmd_check() {
  local found=0 u
  for u in "${SEED_USERS[@]}"; do
    if [ -n "$(user_id_of "$u")" ]; then
      log "PRESENT: ${u} (known public password - remove it)"
      found=1
    fi
  done
  if [ "$found" -eq 1 ]; then
    log "Seed users found. Run: $0 remove-seed-users"
    exit 1
  fi
  log "OK: no seed users in realm '${KC_REALM}'."
}

cmd_remove_seed_users() {
  local u id
  for u in "${SEED_USERS[@]}"; do
    id=$(user_id_of "$u")
    if [ -z "$id" ]; then
      log "  = ${u} not present"
      continue
    fi
    api DELETE "/users/${id}" -o /dev/null || fail "Could not delete ${u}"
    log "  - deleted ${u}"
  done
  log "Done. Make sure at least one real admin exists: $0 create-user <email> admin"
}

random_password() {
  # Satisfies the realm policy: length >= 12, upper, lower, digit, special.
  local base
  base=$(openssl rand -base64 48 | tr -dc 'A-Za-z0-9' | head -c 20)
  [ ${#base} -eq 20 ] || fail "Could not generate a random password (is openssl installed?)"
  printf '%sAa7#' "$base"
}

cmd_create_user() {
  local email="${1:-}" role="${2:-admin}" password user_id role_json
  [ -n "$email" ] || usage
  [[ "$email" =~ ^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$ ]] || fail "Not a valid email: ${email}"
  case "$role" in admin|engineer|viewer) ;; *) fail "Role must be admin, engineer or viewer" ;; esac
  case "$email" in *@pwt-migration.local) fail "Refusing to create a @pwt-migration.local seed-style account" ;; esac

  [ -z "$(user_id_of "$email")" ] || fail "User ${email} already exists"

  password=$(random_password)
  # Keycloak returns the new user's id only in the Location header.
  user_id=$(api POST "/users" -D - -o /dev/null -H "Content-Type: application/json" \
    -d "{\"username\":\"${email}\",\"email\":\"${email}\",\"enabled\":true,\"emailVerified\":true,\"requiredActions\":[\"UPDATE_PASSWORD\"],\"credentials\":[{\"type\":\"password\",\"value\":\"${password}\",\"temporary\":true}]}" \
    | tr -d '\r' | grep -i '^location:' | sed 's|.*/||')
  [ -n "$user_id" ] || fail "Could not create ${email}"

  role_json=$(api GET "/roles/${role}") || fail "Realm role '${role}' not found"
  api POST "/users/${user_id}/role-mappings/realm" -o /dev/null \
    -H "Content-Type: application/json" -d "[${role_json}]" \
    || fail "Created ${email} but could not assign role '${role}' - fix it in the admin console"

  log "Created ${email} [role: ${role}]"
  log "One-time password (shown only now, must be changed at first login):"
  echo "${password}"
}

admin_login
case "$1" in
  check)             cmd_check ;;
  remove-seed-users) cmd_remove_seed_users ;;
  create-user)       shift; cmd_create_user "$@" ;;
  *)                 usage ;;
esac
