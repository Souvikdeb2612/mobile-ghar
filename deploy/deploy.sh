#!/usr/bin/env bash
# Runs on the droplet. Switches the app to an image and restarts it.
#   ./deploy.sh ghcr.io/owner/mobile-ghar:sha-abc1234
# Run it with an older tag to roll back. Migrations run when the app starts.
set -euo pipefail
cd "$(dirname "$0")"

IMAGE="${1:?Usage: ./deploy.sh <image>}"
COMPOSE="docker compose -f docker-compose.prod.yml"

if grep -q '^APP_IMAGE=' .env; then
  sed -i "s|^APP_IMAGE=.*|APP_IMAGE=${IMAGE}|" .env
else
  echo "APP_IMAGE=${IMAGE}" >> .env
fi

$COMPOSE pull app
$COMPOSE up -d --remove-orphans

echo "Waiting for the app to report healthy…"
for _ in $(seq 1 30); do
  if $COMPOSE exec -T app wget -qO- http://127.0.0.1:3000/api/health >/dev/null 2>&1; then
    echo "Deployed ${IMAGE}"
    docker image prune -f >/dev/null
    exit 0
  fi
  sleep 5
done
echo "The app didn't become healthy. Check: $COMPOSE logs --tail=100 app" >&2
exit 1
