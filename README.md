# Mobile Ghar: Customer, EMI & Rewards Dashboard

A secure web dashboard for Mobile Ghar, a mobile phone shop in Ambikapatty, Silchar, Assam. It lets the shop:

- look up customers and their phones;
- track EMIs and send WhatsApp reminders;
- send WhatsApp offers to selected customers;
- run the VIP voucher programme;
- see who changed what.

Built by Aestheria Studio. TallyPrime stays the shop's accounting and GST billing system; this app doesn't replace billing.

## Status

Approved and not yet scaffolded. The first task is in `CLAUDE.md`.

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

You'll need Node.js LTS and Docker Desktop. These steps work once the app has been scaffolded in Week 1:

```bash
cp .env.example .env     # fill in local values
docker compose up -d     # local Postgres
npm install
npm run db:migrate
npm run db:seed          # synthetic data only
npm run dev
```

WhatsApp sending is off by default outside production (`WHATSAPP_SEND_MODE=dry-run`). To test with real messages, switch to `allowlist` and add your own number to `WHATSAPP_TEST_ALLOWLIST`.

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
│   ├── proposal.pdf
│   └── client-brief/  client's original documents (reference only)
├── src/               app code (created in Week 1)
└── data/              local import files; git-ignored, never committed
```

## Running costs, paid by Mobile Ghar

- **Hosting**: a DigitalOcean droplet with daily backups, about ₹900 a month.
- **WhatsApp**: Meta's per-message charges, e.g. about ₹0.14 per EMI reminder and about ₹1.02 per offer message.

Details are in `SPEC.md` §8 and `docs/whatsapp.md`.
