#!/usr/bin/env bash
# Bootstrap the default development stack from a Git checkout.
set -euo pipefail
cd "$(dirname "$0")/.."

setup_lock="$(git rev-parse --git-path local-setup.lock)"
if ! mkdir "$setup_lock" 2>/dev/null; then
  echo "Local setup is already running. If it was interrupted, remove $setup_lock after it has stopped." >&2
  exit 1
fi
trap 'rmdir "$setup_lock"' EXIT

node <<'NODE'
const { randomBytes } = require("node:crypto");
const { existsSync, readFileSync, writeFileSync } = require("node:fs");

try {
  if (!existsSync(".env")) {
    const secret = randomBytes(32).toString("base64");
    const template = readFileSync(".env.example", "utf8");
    writeFileSync(".env", template.replace(/^AUTH_SECRET=.*$/m, `AUTH_SECRET=${secret}`), {
      flag: "wx",
      mode: 0o600,
    });
    console.log("Created .env for local development.");
  }

  process.loadEnvFile(".env");
  if (process.env.APP_ENV !== "development" || (process.env.AUTH_SECRET?.length ?? 0) < 32) {
    throw new Error("Set APP_ENV=development and AUTH_SECRET to at least 32 characters in .env.");
  }

  for (const [name, database] of [
    ["DATABASE_URL", "mobileghar"],
    ["TEST_DATABASE_URL", "mobileghar_test"],
  ]) {
    const value = process.env[name] ?? "";
    const url = URL.canParse(value) ? new URL(value) : null;
    if (!url || !["postgres:", "postgresql:"].includes(url.protocol)
        || !["localhost", "127.0.0.1"].includes(url.hostname)
        || (url.port || "5432") !== "5432" || url.pathname !== `/${database}` || url.search) {
      throw new Error(`Set ${name} to the local Compose database ${database}. See .env.example.`);
    }
  }
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
NODE

# The Postgres container reads the public init SQL as its own user.
chmod a+rx deploy/initdb
chmod a+r deploy/initdb/01-test-database.sql
docker compose up -d --wait db
npm ci --no-audit --no-fund

# The seed command resets the schema. Use it only for a fresh Compose database.
has_tables="$(docker compose exec -T db psql -XAt -v ON_ERROR_STOP=1 -U mobileghar -d mobileghar -c "
  select exists (
    select 1 from information_schema.tables
    where table_schema not in ('information_schema', 'pg_catalog')
      and table_type = 'BASE TABLE'
  );")"

case "$has_tables" in
  f) npm run db:seed ;;
  t) npm run db:migrate ;;
  *) echo "Could not determine whether the local database is empty." >&2; exit 1 ;;
esac

printf '\nStart the app with npm run dev and open http://localhost:3000.\n'
