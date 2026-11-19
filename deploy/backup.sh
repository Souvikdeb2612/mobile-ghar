#!/usr/bin/env bash
# Nightly off-site backup (SPEC §3.9): a compressed pg_dump uploaded to
# S3-compatible storage, keeping BACKUP_RETENTION_DAYS (30) days.
# Runs from cron on the server (see setup-server.sh).
set -euo pipefail
cd "$(dirname "$0")"

# Read one value from .env. The file is never run as shell code, so values with
# spaces (BOOTSTRAP_ADMIN_NAME=Shop owner) and inline comments are safe.
setting() {
  local v
  v=$(grep -E "^$1=" .env | tail -n 1 || true)
  v=${v#*=}
  v=${v%%[[:space:]]#*}
  v=${v%"${v##*[![:space:]]}"}
  v=${v#[\"\']}
  v=${v%[\"\']}
  printf '%s' "$v"
}
BACKUP_S3_ENDPOINT=$(setting BACKUP_S3_ENDPOINT)
BACKUP_S3_BUCKET=$(setting BACKUP_S3_BUCKET)
BACKUP_S3_ACCESS_KEY_ID=$(setting BACKUP_S3_ACCESS_KEY_ID)
BACKUP_S3_SECRET_ACCESS_KEY=$(setting BACKUP_S3_SECRET_ACCESS_KEY)
BACKUP_RETENTION_DAYS=$(setting BACKUP_RETENTION_DAYS)
POSTGRES_USER=$(setting POSTGRES_USER)
POSTGRES_DB=$(setting POSTGRES_DB)

: "${POSTGRES_USER:?}" "${POSTGRES_DB:?}"
case "$(setting BACKUP_STORAGE)" in
  local)
    umask 077
    REMOTE=/var/backups/mobile-ghar
    install -d -m 700 "$REMOTE"
    ;;
  ""|s3)
    : "${BACKUP_S3_ENDPOINT:?}" "${BACKUP_S3_BUCKET:?}" "${BACKUP_S3_ACCESS_KEY_ID:?}" "${BACKUP_S3_SECRET_ACCESS_KEY:?}"
    export RCLONE_CONFIG_OFFSITE_TYPE=s3
    export RCLONE_CONFIG_OFFSITE_PROVIDER=Other
    export RCLONE_CONFIG_OFFSITE_ENDPOINT="$BACKUP_S3_ENDPOINT"
    export RCLONE_CONFIG_OFFSITE_ACCESS_KEY_ID="$BACKUP_S3_ACCESS_KEY_ID"
    export RCLONE_CONFIG_OFFSITE_SECRET_ACCESS_KEY="$BACKUP_S3_SECRET_ACCESS_KEY"
    REMOTE="offsite:${BACKUP_S3_BUCKET}/mobile-ghar"
    ;;
  *) echo "Unknown BACKUP_STORAGE. Set local or s3." >&2; exit 1 ;;
esac

STAMP=$(date +%Y-%m-%d_%H%M)
TARGET="${REMOTE}/mobileghar_${STAMP}.dump"

# Upload under a temporary name and rename only if pg_dump finished cleanly.
docker compose -f docker-compose.prod.yml exec -T db \
  pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom --compress=9 --no-owner \
  | rclone rcat "${TARGET}.partial"
rclone moveto "${TARGET}.partial" "$TARGET"

# Prove the upload is readable and not empty.
SIZE=$(rclone size --json "$TARGET" | sed -n 's/.*"bytes":\([0-9]*\).*/\1/p')
if [ -z "$SIZE" ] || [ "$SIZE" -lt 1024 ]; then
  echo "$(date '+%Y-%m-%dT%H:%M:%S%z') Backup looks empty: $TARGET" >&2
  exit 1
fi

rclone delete --min-age "${BACKUP_RETENTION_DAYS:-30}d" "$REMOTE/"
echo "$(date '+%Y-%m-%dT%H:%M:%S%z') Backup OK: $TARGET (${SIZE} bytes)"
