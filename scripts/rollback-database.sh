#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(dirname "$SCRIPT_DIR")"

# Reverts the single most recent migration for one or more backend
# services (this is exactly what `typeorm migration:revert` does per
# service - it cannot revert further back in one call). This is a
# DATABASE SCHEMA rollback. It is a different operation from an
# APPLICATION rollback (redeploying an older container image), and doing
# one does not undo the need for the other:
#
#   - If you redeploy an older image WITHOUT reverting the schema, the
#     old code runs against a newer schema than it was written for. This
#     is usually fine for a purely additive migration but will break the
#     old code if the migration being left in place removed/renamed a
#     column or table the old code still reads.
#
#   - If you revert the schema WITHOUT rolling back the application, the
#     currently-running (newer) code keeps running against an OLDER
#     schema than it expects, which will break anything in that code
#     that depends on what the reverted migration added.
#
# In almost every real incident, the safe order is: roll back (or stop)
# the application first, confirm nothing is still writing against the
# newer schema, THEN revert the database. Reverting the database while
# the newer application version is still serving traffic is rarely
# correct - this script does not do that for you automatically, and does
# not guess which order is safe for your situation.
#
# This script never runs unattended: it always shows what will be
# reverted and requires typed confirmation before touching the database.

FILTER="./apps/backend/*"
FORCE=false
while [ $# -gt 0 ]; do
  case "$1" in
    --filter)
      FILTER="$2"
      shift 2
      ;;
    --force-production-rollback)
      FORCE=true
      shift
      ;;
    *)
      echo "Unknown argument: $1" >&2
      echo "Usage: $0 [--filter <turbo-filter>] [--force-production-rollback]" >&2
      exit 1
      ;;
  esac
done

if [ -f "$ROOT_DIR/.env" ]; then
  set -o allexport
  source "$ROOT_DIR/.env"
  set +o allexport
fi

DB_HOST="${PWT_MS_DB_HOST:-localhost}"
DB_NAME="${PWT_MS_DB_NAME:-pwt-migration}"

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

if [ "${#PROD_REASONS[@]}" -gt 0 ] && [ "$FORCE" != "true" ]; then
  echo "[pwt-migration] REFUSING to run: this looks like a production environment."
  for reason in "${PROD_REASONS[@]}"; do
    echo "  - $reason"
  done
  echo ""
  echo "If this is genuinely an emergency database rollback on a production-like"
  echo "host - and you have already confirmed the application side is safe to"
  echo "proceed (see the header of this script) - re-run with:"
  echo "  bash scripts/rollback-database.sh --force-production-rollback [--filter <turbo-filter>]"
  exit 1
fi

echo "[pwt-migration] Database schema rollback - target filter: '$FILTER' on host '$DB_HOST' / db '$DB_NAME'"
echo "[pwt-migration] This will revert the single most recent migration for every service matched"
echo "[pwt-migration] by that filter. This does NOT roll back application code - see this script's"
echo "[pwt-migration] header comment if you have not already handled that separately."
echo ""
echo "[pwt-migration] Migrations that would be reverted (dry run via 'migration:show'):"
cd "$ROOT_DIR"
npx turbo run migration:show --filter="$FILTER" 2>&1 | grep -E '^\S+:migration:show:\s*\[X\]' | tail -n +1 || true
echo ""

if [ "${#PROD_REASONS[@]}" -gt 0 ]; then
  read -r -p "Type the database name ('$DB_NAME') to confirm this production-marked rollback: " CONFIRM
  if [ "$CONFIRM" != "$DB_NAME" ]; then
    echo "Aborted - confirmation did not match database name."
    exit 0
  fi
else
  read -r -p "Type 'yes' to revert the most recent migration for '$FILTER': " CONFIRM
  if [ "$CONFIRM" != "yes" ]; then
    echo "Aborted."
    exit 0
  fi
fi

echo "[pwt-migration] Reverting..."
node scripts/migrate.mjs revert --filter "$FILTER"
echo "[pwt-migration] Done. Re-run with the same --filter and check 'migration:show' output to confirm."
