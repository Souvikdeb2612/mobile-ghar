# Deploying and running Mobile Ghar

For the developer setting up and handing over production. The app runs on one DigitalOcean droplet (Singapore, SGP1, 1 GB RAM) with Postgres and Caddy beside it. GitHub Actions builds the Docker image; the droplet only pulls and runs it. Never build on the droplet.

```
GitHub (push to main) ──► CI: lint, typecheck, unit, database and end-to-end tests
                         └─► image: ghcr.io/<owner>/<repo>:sha-xxxxxxx and :latest
                              └─► deploy (optional): ssh droplet  /opt/mobile-ghar/deploy.sh <image>

Droplet /opt/mobile-ghar
  docker-compose.prod.yml   app (Next.js + background jobs) · db (Postgres 18) · caddy (HTTPS)
  .env                      secrets (from deploy/env.production.example)
  Caddyfile, deploy.sh, backup.sh, restore.sh
```

## 1. Accounts (owned by Mobile Ghar)

- **DigitalOcean**: the client's account, with Aestheria Studio invited to the team.
- **Domain DNS**: an `A` record for the subdomain (for example `app.<client-domain>`) pointing to the droplet's IP. Set it before the first start so Caddy can get a certificate.
- **Meta Business portfolio and WhatsApp Business Account**: see `docs/whatsapp.md` → Setup.
- **Object storage** for off-site backups: a Backblaze B2 or Cloudflare R2 bucket, with a key that can only read and write that bucket.

## 2. Create the droplet

1. Ubuntu LTS, Basic, 1 GB / 1 vCPU, region **SGP1**, with **daily backups** switched on (only offered in some regions; SGP1 has them).
2. Add your SSH key. Then, as root:

   ```bash
   scp deploy/setup-droplet.sh root@<ip>:/root/
   ssh root@<ip> bash /root/setup-droplet.sh
   ```

   This installs Docker and rclone, adds 2 GB of swap, sets the time zone to Asia/Kolkata, opens only SSH, HTTP and HTTPS, and schedules the nightly backup at 02:30 IST.

3. Copy the runtime files:

   ```bash
   scp deploy/docker-compose.prod.yml deploy/Caddyfile deploy/deploy.sh deploy/backup.sh deploy/restore.sh root@<ip>:/opt/mobile-ghar/
   scp deploy/env.production.example root@<ip>:/opt/mobile-ghar/.env
   ssh root@<ip> chmod 600 /opt/mobile-ghar/.env
   ```

4. Fill in `/opt/mobile-ghar/.env` on the droplet: `APP_DOMAIN`, `APP_URL`, a fresh `AUTH_SECRET` and `POSTGRES_PASSWORD` (`openssl rand -base64 32`), the `BOOTSTRAP_ADMIN_*` lines for the proprietor's first login, the backup bucket, and the WhatsApp values when they exist. Keep `WHATSAPP_SEND_MODE=allowlist` until go-live.

## 3. Let the droplet pull images

The image is private in GitHub Container Registry. For this repository it is `ghcr.io/souvikdeb2612/mobile-ghar` (registry names are lowercase). GitHub Packages only accepts a **personal access token (classic)**, not a fine-grained one. Create a classic token with only the `read:packages` scope, then on the droplet:

```bash
echo <token> | docker login ghcr.io -u <github-user> --password-stdin
```

## 4. First start

```bash
cd /opt/mobile-ghar
./deploy.sh ghcr.io/<owner>/<repo>:latest
docker compose -f docker-compose.prod.yml logs --tail=50 app
```

On start the app applies database migrations, creates the first admin from `BOOTSTRAP_ADMIN_*` (only while there are no users), and starts the background jobs. **Then delete `BOOTSTRAP_ADMIN_PASSWORD` from `.env`.** The proprietor signs in, changes nothing else yet, and adds staff accounts in Settings → Users.

On the first start the app also loads the default lenders, brands and reward slabs (SPEC §3.5 and §3.7) into any of those lists that are empty. Check them in Settings before importing data. Register WhatsApp templates in Settings → Templates once Meta approves them.

## 5. Automatic deploys

In the GitHub repository:

- Variable `DEPLOY_ENABLED` = `true`
- Secrets `DROPLET_HOST`, `DROPLET_USER` (a user in the `docker` group, or root) and `DROPLET_SSH_KEY` (a key used only for deploys)
- An environment named `production` (add required reviewers there if you want a manual approval step)

Every push to `main` then runs all tests, builds the image, and runs `deploy.sh` with the new `sha-` tag. To run the whole pipeline again without a new commit, use Actions → CI and deploy → Run workflow on `main`. To roll back, run `./deploy.sh ghcr.io/<owner>/<repo>:sha-<older>` on the droplet. Migrations only move forward, so roll back only to a version with the same schema, or restore a backup.

## 6. WhatsApp webhook

In Meta's App Dashboard → WhatsApp → Configuration:

- Callback URL: `https://<APP_DOMAIN>/api/whatsapp/webhook`
- Verify token: the value of `WHATSAPP_WEBHOOK_VERIFY_TOKEN`
- Subscribe to the `messages` field.

Every request is checked against `WHATSAPP_APP_SECRET`; unsigned requests get 401. Settings → General shows which WhatsApp values are set.

Sending modes (`WHATSAPP_SEND_MODE`): `dry-run` records messages as not sent; `allowlist` sends only to numbers in `WHATSAPP_TEST_ALLOWLIST`; `live` sends to customers and is refused unless `APP_ENV=production`.

## 7. Backups and restore test (SPEC §3.9)

- DigitalOcean takes daily droplet backups.
- `backup.sh` runs nightly from cron: `pg_dump` (custom format), uploaded with rclone, kept for `BACKUP_RETENTION_DAYS` (30). The log is `/var/log/mobile-ghar-backup.log`.

Run one by hand and test a restore **before handover**:

```bash
cd /opt/mobile-ghar
./backup.sh
./restore.sh --list
./restore.sh --test mobileghar_<date>.dump     # restores into a scratch database and counts rows
```

`./restore.sh --live <file>` replaces the live database after asking for confirmation. It stops the app while it runs.

## 8. Day to day

| Task | Command (in `/opt/mobile-ghar`) |
| --- | --- |
| App logs | `docker compose -f docker-compose.prod.yml logs -f --tail=100 app` |
| Restart | `docker compose -f docker-compose.prod.yml restart app` |
| Database shell | `docker compose -f docker-compose.prod.yml exec db psql -U mobileghar` |
| Health | `curl -s https://<APP_DOMAIN>/api/health` |
| Disk | `df -h` and `docker system df` |

Phone numbers are masked in logs. The app keeps 50 MB of logs at most; Postgres 30 MB.

## 9. Memory on 1 GB

Postgres is tuned small (`shared_buffers=128MB`), Node's heap is capped at 384 MB, and there is 2 GB of swap. Background jobs run inside the app process to save memory. If the droplet runs short (watch `free -m` during a big import), resize to the 2 GB droplet; no other change is needed.

## 10. Handover checklist

- [ ] App on the client's subdomain over HTTPS; `/api/health` returns `{"ok":true}`.
- [ ] Bootstrap password removed from `.env`; proprietor and staff accounts created.
- [ ] Nightly backup ran and `restore.sh --test` passed; DigitalOcean backups on.
- [ ] Templates approved in all four languages and registered; daily limit set to Meta's tier.
- [ ] Real data imported; dry-run reports with failed rows shared with the client.
- [ ] `WHATSAPP_SEND_MODE=live` only after allowlist testing.
- [ ] Credentials, source code and a database dump handed over; Aestheria's tokens and SSH keys removed or rotated after the support period.
