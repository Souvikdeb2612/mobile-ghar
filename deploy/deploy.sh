#!/usr/bin/env bash
# Runs on the droplet. Switches the app to an image and restarts it.
#   ./deploy.sh mobile-ghar:sha-abc1234                  (copied here by npm run release)
#   ./deploy.sh ghcr.io/owner/mobile-ghar:sha-abc1234    (pulled from the registry)
# Run it with an older tag to roll back. Migrations run when the app starts.
set -euo pipefail
cd "$(dirname "$0")"

IMAGE="${1:?Usage: ./deploy.sh <image>}"
COMPOSE="docker compose -f docker-compose.prod.yml"

# An image name without a registry was built on the developer's Mac and must
# already be here; one with a registry (ghcr.io/...) is pulled below.
case "$IMAGE" in
  */*) ;;
  *)
    if ! docker image inspect "$IMAGE" >/dev/null 2>&1; then
      echo "${IMAGE} isn't on this server. From the Mac, run: npm run release -- --to <user>@<droplet>" >&2
      echo "Images here: $(docker image ls mobile-ghar --format '{{.Repository}}:{{.Tag}}' | tr '\n' ' ')" >&2
      exit 1
    fi
    ;;
esac

if grep -q '^APP_IMAGE=' .env; then
  sed -i "s|^APP_IMAGE=.*|APP_IMAGE=${IMAGE}|" .env
else
  echo "APP_IMAGE=${IMAGE}" >> .env
fi

case "$IMAGE" in */*) $COMPOSE pull app ;; esac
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
