#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(dirname "$SCRIPT_DIR")"

# --force-production-reset is required in addition to the safety checks
# below before this script will touch anything that looks like production.
# It exists for emergency recovery only (e.g. rebuilding a broken
# environment from scratch) - it is not a normal operational step.
FORCE=false
for arg in "$@"; do
  case "$arg" in
    --force-production-reset) FORCE=true ;;
  esac
done

# Load .env if present (same precedence as before this change)
if [ -f "$ROOT_DIR/.env" ]; then
  set -o allexport
  source "$ROOT_DIR/.env"
  set +o allexport
fi

DB_HOST="${PWT_MS_DB_HOST:-localhost}"
DB_PORT="${PWT_MS_DB_PORT:-5432}"
DB_USER="${PWT_MS_DB_USER:-pwt-migration}"
DB_PASS="${PWT_MS_DB_PASS:-pwt-migration_dev}"
DB_NAME="${PWT_MS_DB_NAME:-pwt-migration}"

# --- Production safety guard -------------------------------------------
# Refuse to run against anything that looks like production unless the
# operator explicitly passes --force-production-reset. Three independent
# signals are checked; any one of them is enough to trip the guard.
PROD_REASONS=()

if [ "${NODE_ENV:-}" = "production" ]; then
  PROD_REASONS+=("NODE_ENV=production")
fi

case "$DB_HOST" in
  localhost|127.0.0.1|host.docker.internal) ;;
  *) PROD_REASONS+=("PWT_MS_DB_HOST='$DB_HOST' is not in the recognized local/dev allowlist (localhost, 127.0.0.1, host.docker.internal)") ;;
esac

if [ "${PWT_MS_ENVIRONMENT:-}" = "production" ] || [ -f "$ROOT_DIR/.production" ] || [ -f "/etc/pwt-migration/production" ]; then
  PROD_REASONS+=("an explicit production marker is present (PWT_MS_ENVIRONMENT=production, $ROOT_DIR/.production, or /etc/pwt-migration/production)")
fi

if [ "${#PROD_REASONS[@]}" -gt 0 ]; then
  echo "[pwt-migration] REFUSING to run: this looks like a production environment."
  for reason in "${PROD_REASONS[@]}"; do
    echo "  - $reason"
  done
  echo ""
  if [ "$FORCE" != "true" ]; then
    echo "This script performs an irreversible DROP DATABASE + CREATE DATABASE."
    echo "It is for local/dev database resets only. If this is genuinely an"
    echo "emergency recovery on a production-like host, re-run with:"
    echo "  bash scripts/reset-db.sh --force-production-reset"
    echo "You will be asked to type the exact database name to confirm."
    exit 1
  fi
  echo "[pwt-migration] --force-production-reset was passed. Proceeding to the"
  echo "confirmation prompt below - this is your last chance to abort."
fi

# --- Confirmation prompt -------------------------------------------------
if [ "${#PROD_REASONS[@]}" -gt 0 ]; then
  echo "[pwt-migration] DANGER: about to DROP and RECREATE database '$DB_NAME' on host '$DB_HOST'."
  read -r -p "Type the database name ('$DB_NAME') to confirm: " CONFIRM
  if [ "$CONFIRM" != "$DB_NAME" ]; then
    echo "Aborted - confirmation did not match database name."
    exit 0
  fi
else
  echo "[pwt-migration] WARNING: This will DROP and RECREATE the '$DB_NAME' database on '$DB_HOST'."
  read -r -p "Type 'yes' to confirm: " CONFIRM
  if [ "$CONFIRM" != "yes" ]; then
    echo "Aborted."
    exit 0
  fi
fi

export PGPASSWORD="$DB_PASS"

echo "[pwt-migration] Dropping database '$DB_NAME'..."
psql -h "$DB_HOST" -p "$DB_PORT" -U "$DB_USER" -d postgres -c "DROP DATABASE IF EXISTS \"$DB_NAME\";"

echo "[pwt-migration] Creating database '$DB_NAME'..."
psql -h "$DB_HOST" -p "$DB_PORT" -U "$DB_USER" -d postgres -c "CREATE DATABASE \"$DB_NAME\";"

unset PGPASSWORD

# Run every service's own migrations (matches how the real schema is
# actually provisioned everywhere else - see DEPLOYMENT.md and CI's
# migration-check job). The previous version of this script ran only
# packages/database's own (unused, duplicate) migration set via a
# hand-built dist/data-source.js, which does not create any of the real
# per-service tables the running services depend on.
echo "[pwt-migration] Running migrations for all backend services..."
cd "$ROOT_DIR"
npm run migrate:all
echo "[pwt-migration] Database reset complete."
