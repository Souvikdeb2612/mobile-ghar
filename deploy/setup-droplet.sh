#!/usr/bin/env bash
# One-time setup of a fresh Ubuntu droplet. Run as root:
#   bash setup-droplet.sh
# Installs Docker and rclone, adds swap, opens only SSH and HTTPS, sets the
# time zone and schedules the nightly off-site backup.
set -euo pipefail

APP_DIR=/opt/mobile-ghar

apt-get update
apt-get install -y ca-certificates curl gnupg ufw unattended-upgrades

# Docker Engine and the compose plugin, from Docker's repository.
if ! command -v docker >/dev/null; then
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" \
    > /etc/apt/sources.list.d/docker.list
  apt-get update
  apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
fi

# rclone uploads the nightly database dump.
command -v rclone >/dev/null || apt-get install -y rclone

# 2 GB of swap gives the 1 GB droplet room for spikes (e.g. a large import).
if ! swapon --show | grep -q /swapfile; then
  fallocate -l 2G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  echo "/swapfile none swap sw 0 0" >> /etc/fstab
  sysctl -w vm.swappiness=10
  echo "vm.swappiness=10" > /etc/sysctl.d/99-swappiness.conf
fi

timedatectl set-timezone Asia/Kolkata

ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw allow 443/udp
ufw --force enable

mkdir -p "$APP_DIR"
chmod 700 "$APP_DIR"

# Nightly backup at 02:30 IST.
cat > /etc/cron.d/mobile-ghar-backup <<CRON
30 2 * * * root $APP_DIR/backup.sh >> /var/log/mobile-ghar-backup.log 2>&1
CRON

echo "Done. Copy docker-compose.prod.yml, Caddyfile, deploy.sh, backup.sh and restore.sh to $APP_DIR, create $APP_DIR/.env, then follow docs/deploy.md."
