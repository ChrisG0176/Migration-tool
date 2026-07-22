#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(dirname "$SCRIPT_DIR")"

echo "[pwt-migration] WARNING: This will DROP and RECREATE the pwt-migration database."
read -r -p "Type 'yes' to confirm: " CONFIRM
if [ "$CONFIRM" != "yes" ]; then
  echo "Aborted."
  exit 0
fi

# Load .env if present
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

export PGPASSWORD="$DB_PASS"

echo "[pwt-migration] Dropping database '$DB_NAME'..."
psql -h "$DB_HOST" -p "$DB_PORT" -U "$DB_USER" -d postgres -c "DROP DATABASE IF EXISTS \"$DB_NAME\";"

echo "[pwt-migration] Creating database '$DB_NAME'..."
psql -h "$DB_HOST" -p "$DB_PORT" -U "$DB_USER" -d postgres -c "CREATE DATABASE \"$DB_NAME\";"

echo "[pwt-migration] Running migrations..."
cd "$ROOT_DIR/packages/database"
npm run build 2>/dev/null || true
if [ -f "dist/data-source.js" ]; then
  npx typeorm migration:run -d dist/data-source.js
  echo "[pwt-migration] Database reset complete."
else
  echo "[pwt-migration] WARNING: packages/database not built. Run: cd packages/database && npm run migration:run"
fi

unset PGPASSWORD
