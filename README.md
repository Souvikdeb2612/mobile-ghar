# Mobile Ghar: Customer, EMI & Rewards Dashboard

A secure web dashboard for Mobile Ghar, a mobile phone shop in Ambikapatty, Silchar, Assam. It lets the shop:

- look up customers and their phones;
- track EMIs and send WhatsApp reminders;
- send WhatsApp offers to selected customers;
- run the VIP voucher programme;
- see who changed what.

Built by Aestheria Studio. TallyPrime stays the shop's accounting and GST billing system; this app doesn't replace billing.

## Status

The application is deployed. Release `b841b40` added admin business reports and supplier purchase sync alongside the existing Tally sales sync. See the [Tally sync guide](docs/tally-sync.md) for billing PC setup and the live voucher check, and the [project specification](SPEC.md) for open questions.

| When | Milestone |
| --- | --- |
| Week 1 | Kick-off: sample data, reward rules and screens agreed; app scaffolded |
| Weeks 2–3 | Dashboard and tabs built |
| End of week 3 | First working demo for the client |
| Week 4 | Real data imported, fixes, deployment and handover (by end of November 2026) |
| After week 4 | Live testing, staff training, go-live |

## Read these first

- [`SPEC.md`](SPEC.md): what we're building, the rules, the data model and the open questions. This is the source of truth.
- [`CLAUDE.md`](CLAUDE.md): how the coding agent works in this repo.
- [`docs/whatsapp.md`](docs/whatsapp.md): WhatsApp Cloud API rules, limits and costs.
- [`docs/decisions.md`](docs/decisions.md): decisions so far, and why.
- [`docs/proposal.pdf`](docs/proposal.pdf): the one-page proposal the client approved.
- [`docs/client-brief/`](docs/client-brief/): the client's original requirement documents, for reference only.

## Local setup

You'll need Node.js 22.12 or later and Docker with Compose and a running daemon (Docker Desktop, or Colima with Homebrew's `docker-compose` plugin).

```bash
npm run setup:local
npm run dev
```

Setup creates `.env` with a local auth secret if needed, installs the locked dependencies, and starts PostgreSQL with separate development and test databases. A fresh development database gets synthetic records. On an existing database, setup applies pending migrations and preserves its records. For custom ports or databases, use `.env.example` and the individual commands in `CLAUDE.md`.

Open http://localhost:3000. With the demo data, sign in as `admin` / `mobileghar-admin` or `staff` / `mobileghar-staff`. To start a Claude Code session, run `claude` from this repository root so it loads `CLAUDE.md`.

WhatsApp sending is off by default outside production (`WHATSAPP_SEND_MODE=dry-run`). To test with real messages, switch to `allowlist` and add your own number to `WHATSAPP_TEST_ALLOWLIST`.

## Tests

```bash
npm run lint && npm run typecheck && npm test   # before every commit
npm run test:db      # database tests; wipes TEST_DATABASE_URL
npx playwright install chromium                # once per Playwright version
npm run test:e2e     # builds the app and runs Playwright on TEST_DATABASE_URL
python3 -m unittest discover -s connector -v  # Tally connector tests
npx tsx scripts/search-benchmark.ts             # search timings on the current data
```

## Deployment

GitHub Actions runs the checks and builds the Docker image on every push to `main`; if Actions is down, `npm run release` does the same on the developer's Mac. A Vultr server in India runs the image with Postgres and Caddy. See [`docs/deploy.md`](docs/deploy.md). The shop's guide is [`docs/user-guide.md`](docs/user-guide.md).

## Repository layout

```
mobile-ghar/
├── README.md
├── CLAUDE.md          instructions for the coding agent
├── SPEC.md            scope, rules, data model, open questions
├── .env.example
├── docs/
│   ├── whatsapp.md
│   ├── decisions.md
│   ├── deploy.md      production setup, backups, handover checklist
│   ├── user-guide.md  for the shop's staff and proprietor
│   ├── proposal.pdf
│   └── client-brief/  client's original documents (reference only)
├── src/
│   ├── app/           pages, server actions, webhook and health routes
│   ├── components/    UI building blocks
│   ├── lib/           pure rules: money, mobile, IMEI, EMI, slabs, vouchers, dates…
│   └── server/        database, auth, services, WhatsApp, imports, background jobs
├── drizzle/           migrations
├── scripts/           migrate, seed, create-admin, worker, search benchmark
├── tests/             unit, database and end-to-end tests
├── deploy/            production compose file, Caddyfile, server setup, deploy and backup scripts
├── Dockerfile
└── data/              local import files; git-ignored, never committed
```

## Running costs, paid by Mobile Ghar

- **Hosting**: a Vultr server in India with daily backups, about ₹670 a month.
- **WhatsApp**: Meta's per-message charges, e.g. about ₹0.14 per EMI reminder and about ₹1.02 per offer message.

Details are in `SPEC.md` §8 and `docs/whatsapp.md`.
