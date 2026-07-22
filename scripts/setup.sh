#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(dirname "$SCRIPT_DIR")"

echo "[pwt-migration] Starting setup..."

# Check prerequisites
command -v node >/dev/null 2>&1 || { echo "ERROR: Node.js not found. Install Node >= 20."; exit 1; }
command -v npm >/dev/null 2>&1  || { echo "ERROR: npm not found."; exit 1; }
command -v docker >/dev/null 2>&1 || { echo "WARNING: Docker not found. Infrastructure services will not start."; }

NODE_VERSION=$(node --version | sed 's/v//' | cut -d. -f1)
if [ "$NODE_VERSION" -lt 20 ]; then
  echo "ERROR: Node.js >= 20 required, found v${NODE_VERSION}."
  exit 1
fi

# Copy .env if it doesn't exist
if [ ! -f "$ROOT_DIR/.env" ]; then
  cp "$ROOT_DIR/.env.example" "$ROOT_DIR/.env"
  echo "[pwt-migration] Created .env from .env.example — review and update values."
fi

# Install dependencies
echo "[pwt-migration] Installing npm dependencies..."
cd "$ROOT_DIR"
npm install

# Start infrastructure
if command -v docker >/dev/null 2>&1 && command -v docker-compose >/dev/null 2>&1; then
  echo "[pwt-migration] Starting infrastructure services (postgres, redis, minio, keycloak)..."
  docker-compose -f docker-compose.services.yml up -d
  echo "[pwt-migration] Waiting for PostgreSQL to be ready..."
  until docker-compose -f docker-compose.services.yml exec -T postgres pg_isready -U pwt-migration; do
    sleep 2
  done
fi

# Run database migrations
echo "[pwt-migration] Running database migrations..."
cd "$ROOT_DIR"
npm run migrate:all 2>/dev/null && echo "[pwt-migration] Migrations complete." || echo "[pwt-migration] WARNING: Some migrations failed — check DB env vars and connection."

# Bootstrap Keycloak realm
if command -v docker >/dev/null 2>&1; then
  echo "[pwt-migration] Bootstrapping Keycloak realm..."
  bash "$SCRIPT_DIR/keycloak-bootstrap.sh" || echo "[pwt-migration] WARNING: Keycloak bootstrap failed — realm may not be imported yet."
fi

cd "$ROOT_DIR"
echo ""
echo "[pwt-migration] Setup complete!"
echo ""
echo "  Start all services:    npm run dev"
echo "  Open web app:          http://localhost:3000"
echo "  API Gateway:           http://localhost:3100"
echo "  Swagger (gateway):     http://localhost:3100/api/docs"
echo "  Keycloak admin:        http://localhost:8080  (admin / admin)"
echo "  MinIO console:         http://localhost:9001  (pwt-migration / pwt-migration_dev_secret)"
echo ""
