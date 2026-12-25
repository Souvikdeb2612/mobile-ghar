# CLAUDE.md

Instructions for the coding agent working on this repo.

@AGENTS.md

## What this is

A web dashboard for Mobile Ghar, a mobile phone shop in Silchar, Assam. It covers:

- a customer CRM with each customer's phones and EMIs;
- WhatsApp EMI reminders and offers to selected customers;
- a VIP voucher programme;
- an activity log.

Users are the proprietor (admin) and shop staff, on laptops and phones.

Before any task, read `SPEC.md`; it decides scope and rules. Read `docs/whatsapp.md` before touching anything WhatsApp. `docs/decisions.md` explains why things are the way they are.

## Working agreement

- **Plan first.** Before building a feature, write a short plan covering files, schema changes and tests, and check it against `SPEC.md`.
- **Stay in scope.** Build only what's in SPEC §3. If something seems needed but is in SPEC §4 (out of scope) or isn't mentioned, stop and ask rather than building it.
- **Open questions.** SPEC §9 lists them. Don't guess answers: build the stated default and keep it configurable.
- **Record decisions.** Add each decision to `docs/decisions.md` with the date, the decision and the reason. If scope or rules change, update `SPEC.md` in the same commit.
- **Commits.** Keep them small, with clear messages. Keep `main` deployable.

## Stack

- **App**: Next.js (App Router) with TypeScript in strict mode, using server actions and route handlers.
- **Database**: PostgreSQL with Drizzle ORM and drizzle-kit migrations.
- **UI**: Tailwind CSS and shadcn/ui.
- **Auth**: Better Auth username and password sessions, with Argon2id password hashes.
- **Validation**: zod at every input: forms, route handlers, imports and webhooks.
- **Background jobs**: pg-boss, a queue that runs on Postgres, for scheduling reminders and sending messages. No Redis.
- **Imports**: ExcelJS for `.xlsx`, Papa Parse for CSV.
- **Tests**: Vitest for logic, Playwright for a few end-to-end flows.
- **Deploy**: GitHub Actions builds the Docker image on every push to `main` and pushes it to GitHub Container Registry. It runs on a Vultr server in India behind Caddy for HTTPS. If Actions is down, build and ship from the developer's Mac with `npm run release` (`docs/decisions.md`, 2026-11-12). Never build on the server; it has 1 GB of RAM.

## Local development

Run `npm run setup:local` and then `npm run dev` from the repository root. The setup uses the local Compose PostgreSQL service. It creates a missing `.env`, loads sample data into a fresh database, and migrates an existing one without resetting it. The demo logins and prerequisites are in [README.md](README.md).

Use `mobileghar` for development and `mobileghar_test` for database and browser tests. Run those two test suites in sequence because both reset the test database. Keep WhatsApp in dry-run and use synthetic data for local work.

## Tally and reports

- Release `b841b40` introduced Sales, Finance, and Purchases reports for admins and was deployed on 22 December 2026. The Windows connector reads Sales, Purchase and Journal vouchers from the billing PC's TallyPrime XML export. Journals that settle a customer's own ledger give the customer page's finance and cash split (`src/lib/payment-split.ts`, `src/server/services/payments.ts`). Admins move the dates sales and supplier purchases are read from under Imports → Tally sync. A bill without a buyer name creates a customer with a null name; show it with `customerLabel` (`src/lib/customer-name.ts`). See [the Tally sync guide](docs/tally-sync.md) for pairing, backfill, and voucher checks.
- The connector is in `connector/`. Its server entry point is `src/app/api/tally/sync/route.ts`. Reports and the supplier voucher detail are under `src/app/(app)/reports/`.
- Sales and supplier purchase data can be tested locally with the synthetic fixtures in `tests/support/tally.ts` and the report and sync tests. The real company, Tally installation, and Windows connector belong to the billing PC. Live acceptance uses a known real voucher and compares its reference, item quantities, and total against Tally.
- Purchase cost and profit in the Sales report require a verified Tally valuation for the items sold. Start by checking one sold model in the shop's Tally **Stock Summary → F7 (Show Profit)** and confirming the valuation method. The sales-register fixture has Cost of Sales and Gross Profit headers without verified values. The supplier purchase totals are for vouchers received during the selected period. See `docs/decisions.md` (21 December 2026) for the outstanding mappings.

## Commands

- `npm run setup:local`: prepare a local checkout and its databases
- `npm run dev`: local dev server
- `npm run lint`, `npm run typecheck` and `npm test`: run all three before every commit (`typecheck` runs `next typegen` first; `test` is the unit tests)
- `npm run test:db`: database tests against `TEST_DATABASE_URL`, which they wipe
- `npm run test:e2e`: Playwright flows; builds the app and resets and seeds `TEST_DATABASE_URL`
- `python3 -m unittest discover -s connector -v`: Tally connector unit tests
- `npm run db:generate`: create a migration from schema changes (`-- --custom --name=x` for hand-written SQL)
- `npm run db:migrate`: apply migrations
- `npm run db:seed`: wipe the local database and load synthetic seed data (`-- --customers=30000` for search testing)
- `npm run create-admin -- --username=owner --name="Shop owner"`: add an admin from the command line
- `npm run worker`: run the background jobs in their own process (normally they run inside the app)
- `npm run release`: the fallback when Actions is down. It checks, builds and starts the linux/amd64 image for the commit at HEAD, without deploying it (`-- --to root@<server>` also copies it to the server and deploys it; merged commits only)

## Conventions

- **Money**: integer paise in the database and in code. Format as ₹ with Indian digit grouping (`en-IN`) only when displaying.
- **Time**: store UTC. Business logic and display use `Asia/Kolkata`. EMI due dates are plain dates with no time.
- **Phone numbers**: E.164 (`+91XXXXXXXXXX`), normalised on input and on import. The mobile number is the customer's unique key.
- **IMEI**: 15 digits, Luhn-valid, unique across all purchases.
- **Audit log**: every write that matters writes an `audit_log` row in the same transaction, recording who, what, when, and the before and after values. That covers customers, purchases, EMIs, vouchers, settings, users and message sends.
- **No hard deletes** from the UI. Admin archives instead; archived rows are hidden but kept.
- **Permissions** are checked on the server for every action, never only in the UI.
- **Interface text**: English, sentence case, plain words. Buttons say exactly what they do ("Send reminder", "Redeem voucher").
- **Logs**: mask phone numbers in application logs (`+91******1234`). Don't log message bodies or personal details at info level.

## Guardrails

- Real customer data never goes into the repo, seeds, tests, fixtures or screenshots. Local import files live in `data/`, which is git-ignored.
- Never commit `.env` or any secret.
- WhatsApp goes through the official Cloud API only, via Gupshup, a Meta Business Solution Provider (`docs/decisions.md`, 2026-11-18). Never automate WhatsApp Web or the WhatsApp Business app.
- Outside production, `WHATSAPP_SEND_MODE` must be `dry-run` or `allowlist`. In `allowlist` mode, only numbers in `WHATSAPP_TEST_ALLOWLIST` receive messages.
- EMI reminder templates (utility) contain no promotional content. Meta bills mixed templates as marketing.
- Offers only go to customers who have opted in and haven't opted out. Opt-outs take effect immediately and stop all messages.
- EMI reminders only go to customers who agreed to them (`reminders_opt_in`) and haven't opted out. Meta needs opt-in before any template message.
- Never write to the client's TallyPrime or its files. The connector only reads local XML exports from TallyPrime.
- Ask before adding any paid third-party service.

## Definition of done (per feature)

- Matches `SPEC.md`, including permissions and audit logging.
- Has unit tests for its rules, and `lint`, `typecheck` and `test` pass.
- Works on a 360 px phone screen and on a laptop.
- Loading, empty and error states each tell the user what's happening or what to do next.
- `SPEC.md` and `docs/decisions.md` are updated if anything changed.

## Environment

- The developer works on an Apple Silicon (arm64) MacBook. Docker runs through colima with Homebrew's `docker-compose` plugin, not Docker Desktop. Images for the server (linux/amd64) are built in CI, or with `npm run release` on the Mac if Actions is down, and never on the server.
- Production is an Ubuntu server on Vultr in India (Delhi NCR), starting at 1 GB of RAM. Postgres runs on the same server. See [docs/deploy.md](docs/deploy.md) for nightly backups and restore procedures.

## Glossary

- **EMI**: the monthly instalment on a phone bought on finance.
- **Lender (finance company)**: Bajaj Finance, HDB and so on. The lender collects EMIs, not the shop.
- **IMEI**: a phone's 15-digit hardware ID. Dual-SIM phones have two.
- **Bill number**: the invoice number from TallyPrime. It links a purchase to the shop's accounts.
- **VIP card / voucher card**: the physical reward card given to a customer. Its number is linked to a voucher.
- **Utility, marketing and service messages**: WhatsApp's billing categories (see `docs/whatsapp.md`).
- **Service window**: the 24 hours after a customer messages the shop, when free-form replies are allowed.
- **Coexistence**: Meta's feature that lets the shop's existing WhatsApp Business app number also use the Cloud API.
