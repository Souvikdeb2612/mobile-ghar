# Deploying and running Mobile Ghar

For the developer setting up and handing over production. The app runs on one Vultr server (India, Delhi NCR, 1 GB RAM) with Postgres and Caddy beside it. The Docker image is built elsewhere and the server only runs it. Never build on the server.

GitHub Actions builds each release: every push to `main` runs all the tests and pushes the image to GitHub Container Registry (`docs/decisions.md`, 2026-11-12). If Actions is down, `npm run release` builds one on the developer's Mac instead (section 5).

```
GitHub (every push to main) ──► CI: lint, typecheck, unit, database and end-to-end tests
                              └─► image: ghcr.io/<owner>/<repo>:sha-xxxxxxx and :latest
                                   └─► deploy (once turned on): ssh server  /opt/mobile-ghar/deploy.sh <image>

Mac (fallback): npm run release ──► CI's checks on a clean checkout of the commit
                                  └─► image mobile-ghar:sha-xxxxxxx (linux/amd64), started once on an empty database
                                       └─► with --to: copied over SSH, then /opt/mobile-ghar/deploy.sh <image>

Server /opt/mobile-ghar
  docker-compose.prod.yml   app (Next.js + background jobs) · db (Postgres 18) · caddy (HTTPS)
  .env                      secrets (from deploy/env.production.example)
  Caddyfile, deploy.sh, backup.sh, restore.sh
```

## 1. Accounts (owned by Mobile Ghar)

- **Vultr**: the client's account, with Aestheria Studio added as a user (Account → Users) who can manage servers.
- **Domain DNS**: an `A` record for the subdomain (for example `app.<client-domain>`) pointing to the server's IP. Set it before the first start so Caddy can get a certificate.
- **Meta Business portfolio and WhatsApp Business Account**: see `docs/whatsapp.md` → Setup.
- **Object storage** for off-site backups: a Backblaze B2 or Cloudflare R2 bucket, with a key that can only read and write that bucket.

## 2. Create the server

1. In Vultr, Deploy → Cloud Compute → Regular Performance, location **Delhi NCR** (Mumbai or Bangalore also work), Ubuntu LTS x64, the 1 GB / 1 vCPU / 25 GB plan, with **Automatic Backups** on and set to daily. Leave IPv6 and other extras off.
2. Add your SSH key under SSH Keys when deploying. Then, as root:

   ```bash
   scp deploy/setup-server.sh root@<ip>:/root/
   ssh root@<ip> bash /root/setup-server.sh
   ```

   This installs Docker and rclone, adds 2 GB of swap, sets the time zone to Asia/Kolkata, opens only SSH, HTTP and HTTPS, and schedules the nightly backup at 02:30 IST.

3. Copy the runtime files:

   ```bash
   scp deploy/docker-compose.prod.yml deploy/Caddyfile deploy/deploy.sh deploy/backup.sh deploy/restore.sh root@<ip>:/opt/mobile-ghar/
   scp deploy/env.production.example root@<ip>:/opt/mobile-ghar/.env
   ssh root@<ip> chmod 600 /opt/mobile-ghar/.env
   ```

4. Fill in `/opt/mobile-ghar/.env` on the server: `APP_DOMAIN`, `APP_URL`, a fresh `AUTH_SECRET` and `POSTGRES_PASSWORD` (`openssl rand -base64 32`), the `BOOTSTRAP_ADMIN_*` lines for the proprietor's first login, the backup bucket, and the WhatsApp values when they exist. Keep `WHATSAPP_SEND_MODE=allowlist` until go-live.

## 3. Let the server pull images

The fallback, `npm run release`, copies its image over SSH and doesn't need this.

The image is private in GitHub Container Registry. For this repository it is `ghcr.io/souvikdeb2612/mobile-ghar` (registry names are lowercase). GitHub Packages only accepts a **personal access token (classic)**, not a fine-grained one. Create a classic token with only the `read:packages` scope, then on the server:

```bash
echo <token> | docker login ghcr.io -u <github-user> --password-stdin
```

## 4. First start

Check that the latest run on `main` passed (Actions → CI and deploy), then on the server:

```bash
cd /opt/mobile-ghar
./deploy.sh ghcr.io/<owner>/<repo>:latest
```

If Actions is down, run `npm run release -- --to root@<ip>` from the Mac instead (section 5). Then check the start on the server:

```bash
cd /opt/mobile-ghar
docker compose -f docker-compose.prod.yml logs --tail=50 app
```

On start the app applies database migrations, creates the first admin from `BOOTSTRAP_ADMIN_*` (only while there are no users), and starts the background jobs. **Then delete `BOOTSTRAP_ADMIN_PASSWORD` from `.env`.** The proprietor signs in, changes nothing else yet, and adds staff accounts in Settings → Users.

On the first start the app also loads the default lenders, brands and reward slabs (SPEC §3.5 and §3.7) into any of those lists that are empty. Check them in Settings before importing data. Register WhatsApp templates in Settings → Templates once Meta approves them.

## 5. Releases

### With GitHub Actions (the usual way)

Every push to `main` runs all the tests and, if they pass, builds the image and pushes it as `ghcr.io/<owner>/<repo>:sha-xxxxxxx` and `:latest`. Until automatic deploys are turned on, deploy a version by hand on the server:

```bash
cd /opt/mobile-ghar
./deploy.sh ghcr.io/<owner>/<repo>:sha-<commit>
```

To deploy automatically, set these in the GitHub repository:

- Variable `DEPLOY_ENABLED` = `true`
- Repository secrets (Settings → Secrets and variables → Actions) `SERVER_HOST`, `SERVER_USER` (a user in the `docker` group, or root) and `SERVER_SSH_KEY` (a key used only for deploys). On GitHub Free, private repositories can't use environment secrets, so add these to the repository.
- The deploy job runs in an environment named `production`. Protection rules such as required reviewers need a paid plan for a private repository.

Every push to `main` then also runs `deploy.sh` with the new `sha-` tag. To run the whole pipeline again without a new commit, use Actions → CI and deploy → Run workflow on `main`. To roll back, run `./deploy.sh ghcr.io/<owner>/<repo>:sha-<older>` on the server.

### From the Mac (if Actions is down)

Merge the change into `main`, then on the Mac, with Docker and the dev database running:

```bash
git switch main && git pull
npm run release -- --to root@<ip>
```

It takes 10 to 15 minutes. For the commit at HEAD it:

1. runs CI's checks (lint, typecheck, unit, database and end-to-end tests) in a clean checkout of that commit; the tests wipe `TEST_DATABASE_URL`, as `npm run test:db` does;
2. builds the linux/amd64 image `mobile-ghar:sha-xxxxxxx` from that commit only;
3. starts the image once on an empty database and checks that the migrations ran, the first admin was created and the background jobs started;
4. copies the image to the server over SSH (about 100 MB) and runs `deploy.sh`.

It deploys only commits on `origin/main`. Without `--to` it stops after step 3, which is a useful check before merging. `npm run release -- --help` lists the options.

To roll back, on the server: `docker image ls mobile-ghar` lists the versions there, then run `./deploy.sh mobile-ghar:sha-<older>`. Old versions stay on the server for this; remove ones you no longer need with `docker image rm` if the disk fills.

Either way, migrations only move forward, so roll back only to a version with the same schema, or restore a backup.

## 6. WhatsApp webhook

In Meta's App Dashboard → WhatsApp → Configuration:

- Callback URL: `https://<APP_DOMAIN>/api/whatsapp/webhook`
- Verify token: the value of `WHATSAPP_WEBHOOK_VERIFY_TOKEN`
- Subscribe to the `messages` field.

Every request is checked against `WHATSAPP_APP_SECRET`; unsigned requests get 401. Settings → General shows which WhatsApp values are set.

Sending modes (`WHATSAPP_SEND_MODE`): `dry-run` records messages as not sent; `allowlist` sends only to numbers in `WHATSAPP_TEST_ALLOWLIST`; `live` sends to customers and is refused unless `APP_ENV=production`.

## 7. Backups and restore test (SPEC §3.9)

- Vultr takes daily automatic backups of the whole server.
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

Postgres is tuned small (`shared_buffers=128MB`), Node's heap is capped at 384 MB, and there is 2 GB of swap. Background jobs run inside the app process to save memory. If the server runs short (watch `free -m` during a big import), resize to the 2 GB plan (Vultr → the server → Settings → Change Plan); no other change is needed.

## 10. Handover checklist

- [ ] App on the client's subdomain over HTTPS; `/api/health` returns `{"ok":true}`.
- [ ] Bootstrap password removed from `.env`; proprietor and staff accounts created.
- [ ] Nightly backup ran and `restore.sh --test` passed; Vultr automatic backups on.
- [ ] Templates approved in all four languages and registered; daily limit set to Meta's tier.
- [ ] Real data imported; dry-run reports with failed rows shared with the client.
- [ ] `WHATSAPP_SEND_MODE=live` only after allowlist testing.
- [ ] Credentials, source code and a database dump handed over; Aestheria's tokens and SSH keys removed or rotated after the support period.
