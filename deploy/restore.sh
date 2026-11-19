#!/usr/bin/env bash
# Restores an off-site backup.
#   ./restore.sh --list                       list backups
#   ./restore.sh --test mobileghar_X.dump     restore into a scratch database and count rows (safe)
#   ./restore.sh --live mobileghar_X.dump     replace the live database (asks first)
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
COMPOSE="docker compose -f docker-compose.prod.yml"

case "${1:-}" in
  --list)
    rclone lsl "$REMOTE/" | sort -k2,3
    ;;
  --test)
    FILE="${2:?Give the backup file name}"
    $COMPOSE exec -T db dropdb -U "$POSTGRES_USER" --if-exists restore_test
    $COMPOSE exec -T db createdb -U "$POSTGRES_USER" restore_test
    rclone cat "$REMOTE/$FILE" | $COMPOSE exec -T db pg_restore -U "$POSTGRES_USER" -d restore_test --no-owner
    $COMPOSE exec -T db psql -U "$POSTGRES_USER" -d restore_test -c \
      "select (select count(*) from customers) customers, (select count(*) from purchases) purchases, (select count(*) from vouchers) vouchers, (select max(created_at) from audit_log) last_activity;"
    $COMPOSE exec -T db dropdb -U "$POSTGRES_USER" restore_test
    echo "Restore test passed for $FILE."
    ;;
  --live)
    FILE="${2:?Give the backup file name}"
    read -r -p "This replaces ALL current data with $FILE. Type RESTORE to continue: " answer
    [ "$answer" = "RESTORE" ] || { echo "Cancelled."; exit 1; }
    $COMPOSE stop app
    $COMPOSE exec -T db dropdb -U "$POSTGRES_USER" --if-exists "$POSTGRES_DB"
    $COMPOSE exec -T db createdb -U "$POSTGRES_USER" "$POSTGRES_DB"
    rclone cat "$REMOTE/$FILE" | $COMPOSE exec -T db pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner
    $COMPOSE start app
    echo "Restored $FILE."
    ;;
  *)
    sed -n '2,6p' "$0"
    exit 1
    ;;
esac
