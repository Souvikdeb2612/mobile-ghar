#!/usr/bin/env bash
# Builds a release on the developer's Mac, the fallback for when GitHub Actions
# is down (docs/decisions.md, 2026-11-08 and 2026-11-12).
# See `npm run release -- --help`.
# Written for macOS's bash 3.2: no arrays, no newer expansions.
set -euo pipefail

usage() {
  cat <<'EOF'
Usage:
  npm run release                          check, build and start the commit at HEAD
  npm run release -- --to root@<droplet>   ...then copy it to the droplet and deploy it

For the commit at HEAD this:
  1. runs the same checks as CI (lint, typecheck, unit, database and end-to-end
     tests) in a clean checkout of that commit;
  2. builds the linux/amd64 image mobile-ghar:sha-<commit> from that commit only;
  3. starts the image once on an empty database, as the droplet would;
  4. with --to, copies the image over SSH and runs deploy.sh on the droplet.

Only commits on origin/main are deployed; --allow-unmerged lifts that for rehearsals.
Needs Docker (colima start) and the dev database (docker compose up -d). The tests
wipe the database in TEST_DATABASE_URL from .env, as npm run test:db does.
RELEASE_SSH sets the ssh command (default: ssh). DEPLOY_DIR is the folder on the
droplet (default: /opt/mobile-ghar).
EOF
}

TARGET=""
ALLOW_UNMERGED=""
while [ $# -gt 0 ]; do
  case "$1" in
    --to) [ $# -ge 2 ] || { usage >&2; exit 2; }; TARGET="$2"; shift 2 ;;
    --to=*) TARGET="${1#--to=}"; shift ;;
    --allow-unmerged) ALLOW_UNMERGED=1; shift ;;
    -h | --help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage >&2; exit 2 ;;
  esac
done

SSH="${RELEASE_SSH:-ssh}"
DEPLOY_DIR="${DEPLOY_DIR:-/opt/mobile-ghar}"
cd "$(git rev-parse --show-toplevel)"

STEP="setup"
STOPPED=""
step() { STEP="$1"; printf '\n== %s\n' "$1"; }
fail() { STOPPED=1; printf '\nRelease stopped: %s\n' "$1" >&2; exit 1; }

# Reads one value from .env without running it as shell code (as backup.sh does).
setting() {
  local v
  v=$(grep -E "^$1=" .env 2>/dev/null | tail -n 1 || true)
  v=${v#*=}
  v=${v%%[[:space:]]#*}
  v=${v%"${v##*[![:space:]]}"}
  v=${v#[\"\']}
  v=${v%[\"\']}
  printf '%s' "$v"
}

SHA=$(git rev-parse HEAD)
SHORT=$(git rev-parse --short=7 HEAD)
IMAGE="mobile-ghar:sha-${SHORT}"
PG_IMAGE=$(sed -n 's/^[[:space:]]*image:[[:space:]]*\(postgres:[^[:space:]]*\).*/\1/p' deploy/docker-compose.prod.yml | head -n 1)
TEST_DATABASE_URL="${TEST_DATABASE_URL:-$(setting TEST_DATABASE_URL)}"

WORK=$(mktemp -d "${TMPDIR:-/tmp}/mobile-ghar-release.XXXXXX")
NET="mg-release-${SHORT}"
DB="mg-release-db-${SHORT}"
APP="mg-release-app-${SHORT}"

cleanup() {
  docker rm -f "$APP" "$DB" >/dev/null 2>&1 || true
  docker network rm "$NET" >/dev/null 2>&1 || true
  git worktree remove --force "$WORK/src" >/dev/null 2>&1 || true
  rm -rf "$WORK"
  git worktree prune >/dev/null 2>&1 || true
}
on_exit() {
  local rc=$?
  cleanup
  if [ "$rc" -ne 0 ] && [ -z "$STOPPED" ]; then
    printf '\nRelease stopped during "%s" (see the output above). Nothing was deployed unless step 4 had started.\n' "$STEP" >&2
  fi
}
trap on_exit EXIT

[ -n "$TEST_DATABASE_URL" ] || fail "set TEST_DATABASE_URL in .env (see .env.example). The tests wipe that database."
[ -n "$PG_IMAGE" ] || fail "couldn't find the Postgres image in deploy/docker-compose.prod.yml."
docker info >/dev/null 2>&1 || fail "Docker isn't running. Start it with: colima start"

if [ -n "$TARGET" ]; then
  if [ -z "$ALLOW_UNMERGED" ]; then
    git fetch --quiet origin main
    git merge-base --is-ancestor "$SHA" origin/main ||
      fail "commit $SHORT isn't on origin/main. Merge it first: only merged commits are deployed."
  fi
  $SSH "$TARGET" "test -x '$DEPLOY_DIR/deploy.sh'" ||
    fail "can't run $DEPLOY_DIR/deploy.sh on $TARGET over SSH. Set up the droplet first (docs/deploy.md, section 2)."
fi
if ! git diff --quiet HEAD --; then
  echo "Note: uncommitted changes aren't part of this release. It builds commit $SHORT."
fi

step "1/4 Checks on commit $SHORT, in a clean checkout as in CI"
git worktree add --detach --quiet "$WORK/src" "$SHA"
(
  cd "$WORK/src"
  export TEST_DATABASE_URL
  export DATABASE_URL="$TEST_DATABASE_URL"
  export AUTH_SECRET="release-checks-only-release-checks-only"
  export WHATSAPP_SEND_MODE=dry-run
  npm ci --no-audit --no-fund --loglevel=error
  node -e 'const { Client } = require("pg"); const c = new Client(process.env.TEST_DATABASE_URL); c.connect().then(() => c.end()).then(() => process.exit(0), () => process.exit(1));' ||
    { echo "Can't reach TEST_DATABASE_URL. Start the dev database with: docker compose up -d" >&2; exit 1; }
  npm run lint
  npm run typecheck
  npm test
  npm run test:db
  npm run test:e2e
)

step "2/4 Building $IMAGE for linux/amd64 from commit $SHORT"
git archive --format=tar "$SHA" |
  docker buildx build --platform linux/amd64 --load \
    --label "org.opencontainers.image.revision=$SHA" --tag "$IMAGE" -

step "3/4 Starting $IMAGE once on an empty database"
docker network create "$NET" >/dev/null
docker run -d --name "$DB" --network "$NET" \
  -e POSTGRES_USER=mobileghar -e POSTGRES_PASSWORD=smoke -e POSTGRES_DB=mobileghar \
  "$PG_IMAGE" >/dev/null
for _ in $(seq 1 60); do
  docker exec "$DB" pg_isready -q -U mobileghar -d mobileghar >/dev/null 2>&1 && break
  sleep 1
done
docker run -d --name "$APP" --network "$NET" --platform linux/amd64 \
  -e DATABASE_URL="postgres://mobileghar:smoke@${DB}:5432/mobileghar" \
  -e APP_ENV=production -e APP_URL=http://localhost:3000 \
  -e AUTH_SECRET="$(openssl rand -base64 32)" \
  -e MIGRATE_ON_START=true -e RUN_WORKER=true \
  -e BOOTSTRAP_ADMIN_USERNAME=smoke -e BOOTSTRAP_ADMIN_NAME="Smoke test" \
  -e BOOTSTRAP_ADMIN_PASSWORD="$(openssl rand -hex 16)" \
  -e WHATSAPP_SEND_MODE=dry-run \
  "$IMAGE" >/dev/null
healthy=""
for _ in $(seq 1 90); do
  [ "$(docker inspect -f '{{.State.Running}}' "$APP" 2>/dev/null)" = true ] || break
  out=$(docker exec "$APP" wget -qO- http://127.0.0.1:3000/api/health 2>/dev/null || true)
  case "$out" in *'"ok":true'*) healthy=1; break ;; esac
  sleep 2
done
logs=$(docker logs "$APP" 2>&1 || true)
if [ -z "$healthy" ]; then
  printf '%s\n' "$logs" | tail -n 40 >&2
  fail "the image didn't become healthy (its last log lines are above)."
fi
for expected in "Database migrations applied" "Created the first admin account" "Background jobs started"; do
  if ! grep -qF -- "$expected" <<<"$logs"; then
    printf '%s\n' "$logs" | tail -n 40 >&2
    fail "the image is up but didn't log \"$expected\"."
  fi
done
echo "Healthy: migrations applied, first admin created, background jobs started."
docker rm -f "$APP" "$DB" >/dev/null
docker network rm "$NET" >/dev/null

if [ -z "$TARGET" ]; then
  step "Done in $((SECONDS / 60)) min: $IMAGE passed every check. Nothing was deployed."
  echo "To deploy it once it's on main: npm run release -- --to <user>@<droplet>"
  exit 0
fi

step "4/4 Deploying $IMAGE to $TARGET"
echo "Copying the image over SSH (about 100 MB)..."
docker save --platform linux/amd64 "$IMAGE" | gzip | $SSH "$TARGET" 'gunzip | docker load'
$SSH "$TARGET" "'$DEPLOY_DIR/deploy.sh' '$IMAGE'"
step "Done in $((SECONDS / 60)) min: $IMAGE is live on $TARGET."
