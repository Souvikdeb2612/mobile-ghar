# Decisions

Add new entries at the bottom, giving the date, the decision and the reason.

---

**2026-11-03: Phase 1 scope is the approved one-page proposal (`docs/proposal.pdf`).**
That covers the dashboard, customer CRM, WhatsApp reminders and offers, rewards, the activity log, access and handover. The price is ₹40,000:
- ₹15,000 advance;
- ₹15,000 on the first working demo;
- ₹10,000 after go-live and staff training.

Handover is four weeks out, by the end of November 2026. Live testing and training happen after that. Free bug fixing runs for 15 days after go-live.
*Why:* The client's original brief describes a much larger system. Phase 1 covers what fits the budget and the timeline.

**2026-11-03: No live TallyPrime sync. Data comes in through imports of Tally exports and Excel files, and we never write to Tally.**
*Why:*
- TallyPrime is a Windows desktop app. It can only be read over its local XML/HTTP interface while it's running with the company open.
- The client has 13 company data sets, and it isn't confirmed which fields they hold.
- Imports are safer, cheaper and enough for Phase 1. A live sync can be quoted later.

**2026-11-03: WhatsApp uses the official Cloud API directly with Meta (no BSP), on the shop's existing number via coexistence.**
*Why:* There's no monthly platform fee, and the shop keeps using the WhatsApp Business app for chats. Unofficial automation risks a ban on the shop's main number.

**2026-11-03: Paid WhatsApp is used for EMI reminders and small targeted offers only. Offers meant for everyone go out free on a WhatsApp Channel, posted by hand, and possibly by SMS later as an add-on.**
*Why:* A marketing message costs ₹0.8631 plus GST, about ₹1.02, so one offer to 30,000 customers would cost about ₹30,500. EMI reminders are utility messages at about ₹0.14 each.

**2026-11-03: Offers show recipients and estimated cost before sending, and a monthly spending cap blocks overspending. EMI reminders are never blocked by the cap.**
*Why:* The client was worried about WhatsApp costs. Confirm with Souvik whether this was promised to the client in writing (SPEC §9, question 13).

**2026-11-04: Hosting is a DigitalOcean droplet in Singapore (SGP1) with daily backups, plus a nightly off-site database dump. The client pays at cost, about ₹900 a month.**
*Why:* It's cheap and simple. DigitalOcean's daily backups aren't offered in the Bangalore region. An off-site copy guards against losing the DigitalOcean account.

**2026-11-04: The interface is English only. Message templates come in English, Hindi, Bengali and Assamese.**
*Why:* A multilingual interface is out of scope. Messages in the customer's own language matter more.

**2026-11-04: Source code and data belong to Mobile Ghar on full payment.**
*Why:* This is in the agreed terms. Keep the repo free of anything that shouldn't be handed to the client.

**2026-11-06: Stack versions, pinned exactly.** Next.js 16.4.5, React 19.3.1, Drizzle ORM 0.45.4, Better Auth 1.7.18, pg-boss 12.38.1, zod 4.6.7, Tailwind 4.3.4, Vitest 5.1.0, Playwright 1.65.0, Postgres 18.6 and Node 22.23.4 images.
*Why:* Latest stable at scaffold time, with three deliberate exceptions. TypeScript is 6.0.3, not 7.x: typescript-eslint (used by `eslint-config-next`) supports TypeScript below 6.1, and 7 is the native rewrite without the JavaScript API the tooling uses. Drizzle 1.0 is still a release candidate. `.xlsx` files are read with exceljs because the `xlsx` package on npm is the old, unmaintained 0.18.5. ESLint 10 works with `eslint-config-next` 16.4.5 (checked), although three of its plugins don't list ESLint 10 as a peer yet, so npm prints peer warnings.

**2026-11-06: Sign-in uses Better Auth only from the server, with argon2id passwords.**
- The `users` table is Better Auth's user table plus `role` and `active`. Better Auth requires an email, so it holds the placeholder `<username>@users.invalid`. The password hash (argon2id via `@node-rs/argon2`) is in `accounts.password`, as Better Auth expects.
- No `/api/auth` route is mounted, so there is no public sign-up or other auth endpoint; sign-in and sign-out are server actions.
- Sign-in is limited to 5 failures per username and 20 per network address in 15 minutes, in our own `login_attempts` table, because Better Auth's limiter doesn't cover server-side calls.
- Deactivating a user deletes their sessions in the same transaction, and a session hook refuses new sessions for inactive users. Sessions last 7 days.
*Why:* SPEC §3.7 and CLAUDE.md (maintained library, argon2id or bcrypt, server-side permissions), with the smallest attack surface.

**2026-11-06: Background jobs run inside the web process; migrations run on start-up in production.** `RUN_WORKER=true` starts pg-boss in the same Node process (`npm run worker` runs it separately if ever needed). With `MIGRATE_ON_START=true` the app applies migrations under an advisory lock before serving, and creates the first admin from `BOOTSTRAP_ADMIN_*` when there are no users.
*Why:* One process fits the 1 GB droplet, and a deploy is just "pull the image and restart".

**2026-11-06: WhatsApp prices are integer millipaise and GST is basis points.** Estimated cost = recipients × price × (1 + GST), rounded to the paisa. Spend counts queued, sent, delivered and read messages at their estimated cost; failed and skipped messages cost nothing.
*Why:* Meta's prices have fractions of a paisa (₹0.8631), and money stays in integers (CLAUDE.md).

**2026-11-06: The monthly spending cap for offers defaults to ₹1,000.**
*Why:* SPEC §3.4 needs a cap but gives no amount. It's an admin setting; agree the figure with the client (added to SPEC §9).

**2026-11-06: Messages deliberately not sent are recorded as `skipped`, with the reason.** Reasons: dry run, not on the test allowlist, opted out, not opted in, archived, plan closed, instalment already paid, due date passed, offer cancelled.
*Why:* The log should show that a reminder was considered and why it didn't go, without counting it as sent, failed or billed.

**2026-11-06: Assamese templates are registered as separate WhatsApp templates.** Meta's list of template languages (checked November 2026) has Bengali (`bn`) but no Assamese. The registry keeps our template name (shared by its language versions) separate from the WhatsApp Manager name and language code, so an Assamese version can be, for example, `emi_reminder_as` approved under `bn`. Customers with no version in their language get English.
*Why:* SPEC §3.4 needs all four languages. Confirm in Week 1 that Meta approves Assamese text under `bn` (added to SPEC §9).

**2026-11-06: Reminder pacing and safety.** When more first reminders fall on a day than the daily limit allows, the scheduler starts some up to 14 days earlier, never later. Just before sending, the dispatcher re-checks opt-out, plan status and payments; it skips a reminder whose instalment was paid meanwhile or whose due date passed while it waited. Manual reminders are limited to one per plan every 10 minutes.
*Why:* docs/whatsapp.md (pacing, opt-outs) and avoiding duplicate or stale reminders.

**2026-11-06: Opt-outs and opt-ins.** `STOP` and `UNSUBSCRIBE` opt out of everything at once; a reply of `YES` records consent to offers (SPEC §9 Q10). Both lists are settings; the Hindi, Bengali and Assamese words are added once agreed in Week 1. Meta's error 131050 (the person stopped marketing messages in WhatsApp) turns offers off for that customer. Staff can record an opt-out; only the admin can clear one.
*Why:* Opt-outs must take effect immediately and stop all messages (CLAUDE.md), and restarting messages to someone who said stop shouldn't be a counter-staff decision.

**2026-11-06: Who sees what, beyond the SPEC §3.7 table.** Staff can see the message log, because dashboard figures link to it. The "recent activity" section of the customer page is admin-only, like the activity log.
*Why:* Keeps the table's intent: the activity log is admin-only, everything else in "view" is open to staff.

**2026-11-06: Voucher rules where SPEC §3.5 leaves room.**
- One active voucher per bill means per customer and bill number, because bill numbers can repeat across the 13 Tally companies.
- A cancelled voucher frees its card number and its bill, so a mistyped card can be reissued.
- A voucher is valid through its expiry date (IST), inclusive.
- It can only be used on a purchase dated on or after the day it was issued.
- Slabs are compared in whole rupees, so ₹19,999.50 falls in the ₹10,000–₹19,999 slab instead of a gap.
- The SPEC §9 Q2 default (₹3,000 above ₹2,00,000) is a seventh slab with no upper limit, so the admin can change it.
- SPEC §9 Q1 (per bill) and Q5 (pre-printed cards) are built as their defaults. Their alternatives aren't defined yet, so there is no switch for them.
*Why:* Each follows from the spec's wording and keeps the open questions as data or settings.

**2026-11-06: Purchases can be non-phone items; IMEIs are unique across both slots.** `purchases.is_phone` lets accessories have no IMEI. A `purchase_imeis` table, kept in step by a trigger, makes an IMEI unique across `imei1` and `imei2` of all purchases. Bill numbers aren't unique (multi-item bills, several Tally companies).
*Why:* SPEC §3.2 says IMEI 1 is "required for phones" and unique across all purchases; separate unique indexes on each column can't prevent the same IMEI in both columns.

**2026-11-06: Imports run one engine for the dry run and the import.** Each row is checked against the database and earlier rows of the file, then written in its own savepoint, so a bad row fails alone. Files stay in the database only until the import finishes or is cancelled (abandoned uploads are deleted after a day). Dates are read day-first. Unknown brands and lenders fail the row until they're added to the lists. Finance rows without EMI details import without a plan, with a note.
*Why:* SPEC §3.8: the dry run must match the import, re-imports must not duplicate, files must not linger.

**2026-11-06: Activity log details.** Updates record only the changed fields, before and after. Imported records get the same entries as manual ones, tagged with the import. `audit_log`, `login_attempts`, `inbound_events` and `purchase_imeis` have no `updated_at`, because they're append-only or derived.
*Why:* SPEC §3.6 asks for record, field, before and after, and an append-only log.

**2026-11-06: Synthetic seed numbers are +91 90000 xxxxx.**
*Why:* CLAUDE.md's `+91 90000 0xxxx` pattern holds only 10,000 numbers; 30,000 customers need the next two blocks too.

**2026-11-06: Deployment.** GitHub Actions runs every check, builds the image for linux/amd64 and pushes it to GitHub Container Registry; deploying over SSH is switched on with the `DEPLOY_ENABLED` variable. On the droplet, Docker Compose runs the app, Postgres (tuned for 1 GB) and Caddy, with 2 GB of swap. `backup.sh` uploads a nightly `pg_dump` with rclone and keeps 30 days; `restore.sh --test` checks a backup in a scratch database. See docs/deploy.md.
*Why:* CLAUDE.md (build in CI, never on the droplet) and SPEC §3.9.

**2026-11-06: Fixes from an independent code review.** These change or add rules, so they are recorded here:
- **Sign-in limits:** 5 failures per username from one network address, 20 per username from anywhere, and 20 per address, in 15 minutes. Attempts for a username run one at a time, so parallel requests can't skip the count. A password reset by the admin clears the lockout. (Replaces "5 per username" above: an attacker could otherwise keep the only admin locked out with 5 guesses.)
- **Offer spend:** messages still waiting to send always count toward the current month, so an offer queued at the end of last month can't make room under this month's cap. The cap check uses the same rounded per-message cost that spend adds up.
- **Offer text:** text typed for an offer goes into each language version by the variable's label, not its placeholder number. Sending is blocked if a version's labels don't match.
- **Consent:** saving an edit form changes opt-in or opt-out only if that box was changed, so a STOP that arrived while the form was open survives. A STOP or YES received before a number became a customer (or before it was moved to one) is applied when the customer is added or imported.
- **Paid amount:** the purchase edit form no longer sends the paid amount; it changes only through "Update paid amount" or imports. Imports re-read each plan under a lock and change only what the file changes, so a plan closed during an import stays closed.
- **Vouchers:** correcting a purchase's bill number carries over to the voucher it earned.
- **Reminders:** automatic reminders are queued only within 3 hours after the send time. A missed day is caught up the next day while the due date is still ahead. At start-up in allowlist or live mode, reminders that were only recorded in dry-run (or, for live, test) mode are released, so the real ones go out. Reminders for an archived purchase are skipped. A message goes to the customer's current number, even if it changed while the message waited.
- **Sending:** a request that times out isn't retried, because Meta may already have accepted it.
- **Sign-in redirect:** the `next` path must stay on this site.
*Why:* Each was a confirmed path to a wrong charge, an unwanted message or a security gap.

**2026-11-06: Coexistence on the shop's number needs a decision (SPEC §9 Q16).** Meta's coexistence guide, checked today, says only Solution Partners and Tech Providers can connect a WhatsApp Business app number to the Cloud API. The 2026-11-03 plan (direct with Meta, no BSP, the shop's existing number) therefore needs one of these:
- becoming a Tech Provider (Aestheria Studio or Mobile Ghar), which needs business verification and App Review;
- a partner (BSP), which usually charges a monthly fee, so the client must agree;
- a new number used only by the app, whose replies wouldn't reach staff.

The app is unaffected: it sends from whichever Cloud API number is configured.
*Why:* The rest of the WhatsApp setup waits on this, and each route costs time, money or the shop's replies, so the client should choose.

**2026-11-06: The default lenders, brands and reward slabs load on the first production start.** When the app starts with `MIGRATE_ON_START`, it fills any of the three lists that is still empty with the SPEC defaults, logged in the activity log as the system. Lists that have entries are never touched, and entries can only be switched off, so an admin's changes stay. Development databases get the same lists from `npm run db:seed`.
*Why:* A local rehearsal of the production image showed that a new database started with all three lists empty. Staff couldn't record a finance sale or issue a voucher until the admin typed in 24 entries by hand, although SPEC §3.5 and §3.7 call these the defaults.

**2026-11-08: While GitHub Actions can't run, releases are built on the developer's Mac.** `npm run release` (`deploy/release.sh`) takes the commit at HEAD and:

1. runs CI's checks on a clean checkout of it;
2. builds the linux/amd64 image `mobile-ghar:sha-<commit>` from that commit only;
3. starts the image once on an empty database;
4. with `--to`, copies the image to the droplet over SSH and runs `deploy.sh` there.

Only commits on `origin/main` are deployed. `deploy.sh` uses a copied image (a name without a registry) as it is, and still pulls `ghcr.io/...` images. The GitHub Actions workflow stays unchanged, ready for when Actions runs again. The droplet still never builds.
*Why:* Since 6 November GitHub has blocked every Actions job on the account with a billing message, although the account is on GitHub Free, nothing is owed and usage is far below the included amount. Only GitHub Support can lift the block. Building on the Mac needs no new account and costs nothing. Each step was checked locally first: the linux/amd64 build, the start on an empty database, and the tests on Linux.

**2026-11-08: Lenders and brands have other names, and the default lists come with them.** Each entry has `aliases`, which the admin edits in Settings → Lenders and brands.
- **One entry per name.** A name belongs to one entry only, and a new lender that reduces to an existing one ("Bajaj Finance Ltd" next to "Bajaj Finance") is refused.
- **Comparing lender names.** Case, punctuation, bracketed notes and words such as Limited, Ltd, Debtors and A/c are ignored, so "BAJAJ FINANCE LIMITED (DEBTOR)" and "Bajaj Finance Ltd A/c" are Bajaj Finance.
- **Comparing brand names.** A brand name or other name matches at the start of a word in an item name. It can run into a model number (PIXEL10A) but not into more letters (RM isn't RMX).
- **Defaults.** They include the names seen in the sample:
  - lenders: TVS Finance, Chola Mandalam;
  - brands: SM- and Galaxy (Samsung), RM (Realme), iPhone and I Phone (Apple), Pixel, Moto.

  Names that weren't seen (IDFC, say) aren't guessed. Lava joins the default brands, because the shop sells it.
- **Existing databases.** Migration 0003 gives them the same other names. It only fills entries that have none, leaves out a name another entry already uses, and writes each change to the activity log as the system.
*Why:* Tally's ledger and item names differ from the lists' names, and differ from company to company. Other names that the admin can edit handle that without code changes.

**2026-11-08: Search finds a bill by the number at its end.** Digits alone, or the end of a bill number ("SIL/1234"), match bill numbers by their last part without leading zeros, using an expression index (`purchases_bill_tail_idx`).
*Why:* Bill numbers carry a company prefix (MG/SIL/1234), and staff will type the number they see.

**2026-11-08: The client's TallyPrime sales register is imported as it comes.** The first sample is the "TAX INVOICE Register" for one day: title rows, a header row, and then for each bill a bill row, item rows and IMEI rows, with a Grand Total row at the end. The mobile number is typed into the buyer's address, and there are no EMI details. The import recognises this layout and turns each item into a row of the customers import. Assumptions until the client says otherwise (SPEC §9 Q7 and Q17–Q20):
- The bill number, date and buyer come from the bill row.
- The first valid mobile in the address is the customer's mobile, and a second is the alternate.
- A `DOB.dd/mm/yyyy` in the address is the date of birth, unless it would make the buyer under 10.
- What's left of the address, line breaks included, is the address. Its last part is dropped only when the whole part is a payment note ("CASH", "BAJAJ FINANCE"), so "CHOLA ROAD" stays.
- One purchase per item line, or per phone when a line has as many IMEIs as its quantity (or twice as many, for two per phone). Two IMEIs under one phone are IMEI 1 and IMEI 2.
- IMEI rows may be bare digits or labelled ("IMEI1: …"). A number the spreadsheet turned into "3.52E+14" is kept, and the row fails with the reason.
- Lines without an IMEI, such as accessories, are purchases without one. A line that looks like a phone (its name has RAM/storage) gets a note.
- The amount is the bill's gross total (with GST, after discount, as SPEC §9 Q3 says), shared between items by value to the paisa.
- The ledger decides cash or finance, in this order:
  1. A lender's other name means finance with that lender.
  2. So does its name, except for a lender that is also a bank (IDFC FIRST Bank). That one needs a finance word, as in "IDFC FIRST BANK (DEBTOR)", so the shop's own account there ("IDFC FIRST BANK A/C") stays cash.
  3. Cash, a bank account ("CURRENT", "SAVINGS", an account number), card or UPI means cash.
  4. A ledger that looks like a finance company ("(DEBTOR)", "FINANCE", "LOAN", "EMI") but isn't in the list fails the row, so a new lender isn't imported as cash without anyone noticing.
  5. Any other ledger, such as a credit customer's own, is cash with a note.

  The dry run lists every ledger in the file with how it was read and how many rows it covers, so a wrong reading is seen before importing. It is fixed by adding the ledger as another name of the right lender.
- A row gets a note when the payment note at the end of the address disagrees with the ledger ("BAJAJ FINANCE" on a Cash bill).
- The brand is found in the item name by the brands' names and other names. A phone whose brand isn't found imports without one, with a note, and a later re-import fills it in. The variant (RAM/storage) is read from the item name, and the item name is the model, as staff know it from Tally.
- Cancelled bills, and sales to a business with a GSTIN and no mobile number, are skipped with the reason.
- A file counts as a register only for the customers import, and only when it has the Date, Particulars and Voucher No. columns and also Gross Total, Buyer Address or a "… Register" title. A sheet with its own Mobile, IMEI or Model column is read as a plain table.
- A register must have the Gross Total and Value columns and at least one item line, or the upload is refused with what to show in Tally.
- The report gives each row's spreadsheet row and bill number. One file per company per month keeps files well under the 10 MB and 50,000-row limits.
- Message language stays English for imported customers (SPEC §3.2 default), although most Silchar customers speak Bengali (Q20).
*Why:* Asking the shop to reshape Tally exports for 13 companies would be slow and error-prone, and this layout is Tally's standard register. Checked against the sample in a throwaway database: 49 purchases for 48 customers imported, with brand, lender and variant on all of them. The 3 failed rows (two IMEI typos and a 9-digit mobile) are typos in the sample, which is dummy data (corrected 11 November). A re-import created nothing new.

**2026-11-08: A plain sheet's header row is the first row with two or more different values.** Title rows above it, such as a company name across merged cells, are skipped, and report row numbers count from the real sheet row.
*Why:* Before this, a title row was taken as the header row, which left only its own columns to map.

**2026-11-08: The "EMI paid amounts" import also adds EMI details, and EMIs has a "Needs details" list.** The import is now "EMI details and paid amounts":
- A row is matched to a purchase by agreement number, IMEI or bill number. The customer's mobile is used only when the row has none of those, and only when the customer has a single finance purchase, so a row can't land on the wrong purchase. Identifiers that point at different purchases fail the row, and so does an agreement number that differs from the plan's.
- A finance purchase without a plan gets one when the row has the EMI amount, number of EMIs and first EMI date. An existing plan has the given terms and paid amount updated, as before.
- The import type keeps its stored key, `emi_payments`.

EMIs → Needs details lists finance purchases that have no plan, newest first. Each opens the purchase to add its details.
*Why:* Tally has no EMI details, and reminders need them (SPEC §9 Q17). This takes a lender's report or a sheet typed by staff, and the list shows staff what is left to fill in.

**2026-11-11: The client's sample files are dummy data, shared for their layouts and rules.** Their values, and the typos in them, mean nothing, so the client isn't asked to correct anything. Test data in the repo stays synthetic, because the dummy mobile numbers look real.
*Why:* Souvik confirmed it on 11 November, after the client sent a workbook with the Tally register, its sales sheet ("ENTRY") and its VIP card register ("REWARDS").

**2026-11-11: Client answers on vouchers, the number of EMIs and EMI details (SPEC §9 Q17, Q21, Q22).**
- A voucher's value comes from the price of the phone that earned it, not the next phone, as SPEC §3.5 says. Nothing changes.
- The number of EMIs is the total, including any paid in advance.
- The shop has EMI details written down for some current finance customers, and will keep them for every finance sale from now on, in its sales sheet.

*Why:* The client's answers, passed on by Souvik on 11 November.

**2026-11-11: EMI plans record EMIs paid in advance (SPEC §3.3).**
- A plan has "EMIs paid in advance" (default 0). They are instalments 1 to A, count as paid and get no reminders.
- The amount paid includes them, so it can't be less than EMI amount × A.
- When a plan is added, or its terms change, without an amount paid being given (the purchase form, or a sheet with no paid column), the advance EMIs are worked out for the new terms and what was paid beyond the old ones is kept. Adding 2 advance EMIs to a plan with one EMI recorded gives 3 paid, and the next due date stays. An import only overwrites the amount paid when the file gives one, so a payment staff record while it runs is kept.
- Each kind of automatic reminder goes out once per due date as well as once per instalment. Changing the advance EMIs renumbers the instalments but not their dates, so a reminder already sent for a date isn't sent again.
- The first EMI date is the first EMI due after the purchase, after the advance ones. Instalment n is due on the first EMI date plus n − A − 1 months. Plans without advance EMIs are unchanged.
- Balance, closing and reminders still follow the amount paid.

*Why:* The shop's sheet has an advance EMI count, and the client said the number of EMIs includes them. Without this, reminders would go out for EMIs already paid. The first EMI date is read as the first EMI the customer pays after the sale: it is the date on the lender's papers, and the sheet calls it "due". The dummy rows disagree with each other on this, so it is SPEC §9 Q23. If the client means the other date, only how the form and imports read it changes.

**2026-11-11: An import reads the workbook sheet that fits it best, and the admin can choose another (SPEC §3.8).**
- A new upload considers the sheets with data: the visible ones, or the hidden ones if no visible sheet has data.
- It reads a Tally register for the customers import, and otherwise the sheet with the most recognised columns. On a tie, the first sheet wins. A sheet that can't be read (a register missing a column) or has no data rows is passed over, so it doesn't block the upload; the admin can still choose it and see why.
- Imports uploaded before this change have no sheet stored and keep reading the first sheet with data.
- When there is more than one sheet, the import page has **Sheet to import**. Reading another sheet clears the column choices and any dry run. The sheet is stored on the import (`import_jobs.sheet_name`) and the change is logged.

*Why:* The client's template keeps the Tally register, the sales sheet and the VIP card register in one workbook. The app used to read only the first sheet, so the sales sheet was ignored without a word.

**2026-11-11: The shop's sales sheet imports as it is (SPEC §3.8).**
- Its column names are recognised: Selling Price (₹), Phone Model, Storage / Variant, IMEI / Serial, Sale Type, Monthly EMI (₹), EMI Tenure (Months), First EMI Due Date and Advance EMI Count. Column matching ignores the ₹ sign.
- The VIP Customer ID isn't matched automatically. In the template it numbers every row, cash sales included, while the app's VIP card number belongs to one customer. The admin can still choose it.
- In the EMI details import, a cash sale is skipped, and so is a row without EMI details yet. A down payment or agreement number alone isn't EMI details, because the sheet has the down payment from the day of the sale. It still updates a plan that exists. Nor is an advance EMI count of 0.
- The EMI details import matches a sale type column automatically only by names that mean the sale's type ("Sale Type"). A lender's report may have "Payment Mode" for how an EMI was paid, and reading that as cash would skip its rows.
- "IMEI / Serial" is matched to IMEI 1, but "Serial No" isn't in the customers import: a sheet's serial number is often the row number.
- A brand of "Others" leaves the brand empty, or takes it from the model name.
- A finance company of "Other Finance" fails the row and asks for the company's name. Adding "Other Finance" as a lender would put that name in reminders.
- Not imported: the consent columns (SPEC §9 Q24), the advance EMI amount (the count is used), the second and next EMI dates and the status (the app works these out), cost, profit, disbursed and extra amounts (SPEC §4), delivery status, and the follow-up columns.

*Why:* The client will keep EMI details in this sheet from now on, so it should upload without retyping or reshaping. An independent review of the first version found the paid-amount, reminder, sheet and column problems fixed above. Checked against the dummy template in a throwaway database:
- As EMI details, the sales sheet was picked by itself and its 26 cash rows were skipped. Its finance rows matched no purchase, only because the dummy sheet's bills aren't in the dummy register.
- As customers, the only failures were the 4 "Other Finance" rows, one row with 4 of 4 EMIs paid in advance, a US-style date and an IMEI typo.

**2026-11-12: Client answers on the first EMI date and VIP cards (SPEC §9 Q23, Q5).**
- First EMI date: "The first EMI due date is the date of the first EMI they pay." This answered whether it is the first EMI after any paid in advance, so it is read as yes. The app already works this way, so nothing changes. If the client meant the date the advance EMIs were paid, only how the form and imports read the date would change.
- VIP cards: the client sets price bands, and a phone bought in a band gets that band's VIP card (for example, ₹10,000 to ₹20,000). These are the reward slabs, which admin can already edit in Settings, so nothing changes. Each qualifying bill gets its own pre-printed card, recorded on its voucher.
- Not changed yet: the customer's separate VIP card number (SPEC §3.2). It can hold only one card, while a customer earns a card with each qualifying bill. Removing it needs Souvik's decision.

*Why:* The client's answers, passed on by Souvik on 12 November.

**2026-11-12: GitHub Actions builds the releases again.** Every push to `main` runs all the tests and pushes the image to GitHub Container Registry (`sha-…` and `latest`). The droplet runs one with `deploy.sh`, by hand until automatic deploys are turned on (`docs/deploy.md` section 5). `npm run release` on the Mac stays as the fallback for when Actions is down.

*Why:* The Mac route (2026-11-08) was a stopgap while GitHub blocked every Actions job on the account. The block had lifted by the time PR #3 was merged on 8 November, and every push to `main` since has built the image. Souvik asked to switch back on 12 November.

**2026-11-12: Customers no longer have their own VIP card number (SPEC §3.2, §9 Q5).** The field is gone from the customer form and page, search, the customers import and the database (`customers.vip_card_no`, migration `0005`). A VIP card is the voucher card, so its number is recorded on the voucher, and searching for it still finds the customer. Older activity still shows the field's past values.

*Why:* The client said a phone bought in a price band gets that band's VIP card, so a customer can earn a card with each qualifying bill. One number per customer couldn't hold them all, and it repeated the voucher's card number. Souvik agreed on 12 November. The column is dropped rather than left unused, because there is no production data yet.

**2026-11-12: EMI reminders need the customer's consent (SPEC §3.4, §3.8, §9 Q24).**
- Customers have `reminders_opt_in`, with when and how they agreed, like the offers opt-in. Staff tick it on the customer form, which asks how they agreed. Unticking it withdraws it and records when (`reminders_withdrawn_at`). An edit form opened earlier can't undo consent recorded in the meantime.
- Automatic reminders (first and on the due date), manual sends and the dispatcher all check it. A reminder already waiting to send is skipped if consent is withdrawn first ("No reminder consent" in the message log).
- Existing customers start without it, so they get no reminders until it's recorded. EMIs → Needs consent lists active plans whose customer hasn't agreed. The plan and customer pages say why no reminders go out, with a link to record it.
- Both imports read consent columns ("EMI Reminder Consent", "Offers Consent"). A Yes records it, with the time of the import and the source "Imported from a sheet". A No or a blank changes nothing.
- An import never adds back consent the customer withdrew in the app. That covers reminders unticked on their page, and offers unticked or stopped in WhatsApp (Meta error 131050, now recorded in `offers_withdrawn_at`). The report says so. Ticking the box again on the form, or a YES reply for offers, gives it again.
- The EMI details import records consent for the customer with the row's mobile, or else the customer of the purchase the row names, even on a row it skips, such as a cash sale. The shop's sheet is uploaded as EMI details, so this is how its consent reaches the app. An archived customer's consent isn't recorded, and the report says so.
- The offers hint no longer says reminders don't need consent.

*Why:* Meta's rules need opt-in naming the business before any template message, reminders included, and the shop's sheet already records it. Souvik chose this on 12 November (option A). Imports only add consent, because a sheet can be older than consent given or withdrawn since. The shop uploads the same cumulative sheet each month, and an independent review found that without the withdrawal dates, that upload put back consent staff had removed. Withdrawing is deliberate, on the customer's page or by replying STOP.

**2026-11-12: A reminder skipped while consent was withdrawn goes out again once the customer agrees again (SPEC §3.4).** If a customer withdraws consent to reminders, or opts out, after a reminder is queued, the reminder is skipped ("No reminder consent" or "Opted out" in the message log). If they agree again, or the admin lifts the opt-out, before that due date, the next reminder run queues a fresh one. The skipped message stays in the message log; only the bookkeeping row that stops a due date being reminded twice is released, as when switching out of test mode.
*Why:* Without this, the skipped reminder blocked that due date for good, so a customer who said yes again got no reminder until the next instalment.

**2026-11-12: From go-live the app is the shop's main record, and the shop stops keeping its sales sheet (SPEC §3.8, §9 Q6, Q17).** The client's answer, through Souvik: staff will record everything in the app and won't keep a separate sheet.
- The shop's sales sheet is imported once, to bring in existing records, after the Tally registers for the same period. After that, staff enter sales, EMI details and consent in the app, and update paid amounts there (*Update paid amount* or *Record one EMI paid*). There's no monthly sheet upload.
- "EMI Paid Through Date" isn't read. A plan brought in from the sheet counts only its EMIs paid in advance as paid, so an older one shows under EMIs → Overdue, with no automatic reminders, until staff record what has been paid. If many existing customers are affected, the go-live import could read that column once instead; that would first need the client to confirm what the date means.
- The import rules that stop an old sheet undoing consent stay, because a sheet can still be uploaded again.
- Souvik mentioned copying the data to a spreadsheet as a backup, if needed. That would be an export, which is out of scope (§4) and would be quoted separately. Backups don't depend on it: the server's daily backups and the nightly off-site database dump cover them (§3.9).

*Why:* With one place to record sales and payments, the app and a sheet can't disagree, and staff don't type everything twice. Reading the paid-through date would only have mattered for a sheet uploaded every month.

**2026-11-18: Hosting moves to Vultr in India; the 2026-11-04 DigitalOcean plan is replaced (SPEC §3.9, §8).** The client confirmed it. One Vultr Cloud Compute server (Regular Performance, 1 vCPU, 1 GB, 25 GB) in Delhi NCR, with Vultr's automatic backups set to daily, plus the nightly off-site database dump as before. About ₹670 a month with GST, against about ₹875 for DigitalOcean Singapore. Nothing else in the setup changes: Ubuntu, Docker Compose, Postgres and Caddy on the same server, images built in CI. Scripts, docs and GitHub secrets now say "server" instead of DigitalOcean's "droplet" (`setup-server.sh`; `SERVER_HOST`, `SERVER_USER`, `SERVER_SSH_KEY`), renamed before anything was deployed.
*Why:* Cheaper, and the server is in India, near the shop. Vultr offers automatic backups in its Indian locations, which DigitalOcean doesn't in Bangalore.

**2026-11-18: WhatsApp goes through Gupshup, on the shop's existing number (SPEC §3.4, §8, §9 Q16).** The client confirmed it. Gupshup is a Meta Business Solution Provider whose self-serve WhatsApp API supports coexistence, so the shop keeps its number and its WhatsApp Business app. This replaces "directly with Meta, no BSP" (2026-11-03). The accounts are in Mobile Ghar's name, with Souvik added as a team member.
- The app sends approved templates through Gupshup's API and reads Gupshup's delivery reports and incoming messages. Sending through Meta directly stays, for testing with Meta's test number.
- Templates are created in Gupshup, which submits them to Meta. Each one is registered in the app with its Gupshup template ID.
- Costs: Meta's charges at cost, plus Gupshup's $0.001 per message and 6% on marketing messages (checked 8 November 2026).
*Why:* Meta lets only partners connect an existing WhatsApp Business app number (2026-11-06). Becoming a Tech Provider would take weeks of verification and App Review; other BSPs charge ₹1,200 a month or more; a new number would split the shop's chats.

**2026-11-18: How the app talks to Gupshup.** `WHATSAPP_PROVIDER` chooses `gupshup` (production) or `meta` (Meta's Cloud API directly, kept for Meta's test number).
- **Sending:** Gupshup's self-serve template API (`api.gupshup.io/wa/api/v1/template/msg`, form fields, `apikey` header). Templates are named by Gupshup's template ID, stored per language version in `message_templates.gupshup_template_id`. A message whose template has no Gupshup ID waits and is retried, so the admin can add it.
- **Message ids:** Gupshup's own message id is stored in `messages.wamid`, and delivery reports are matched on it (`gsId` on sent, delivered and read; `id` on enqueued and failed). It isn't replaced by WhatsApp's id, or later reports would stop matching. Gupshup drops `gsId` from reports more than a week old, so a late read receipt isn't recorded.
- **Callbacks:** Gupshup's V2 callbacks arrive at `/api/whatsapp/gupshup/<GUPSHUP_WEBHOOK_TOKEN>` and are translated into the events the Meta webhook already handles, so delivery statuses, STOP and YES follow the same rules. Gupshup doesn't sign callbacks (nothing in its docs, checked 18 November 2026), so a secret token in the URL is the check; any other token gets 404.
- **Opt-in at Gupshup:** Gupshup refuses templates to numbers it hasn't marked as opted in (errors 1006 and 1008). The app sends only to customers who agreed (SPEC §3.4), so it marks each recipient as opted in just before sending. The opt-in address comes from Gupshup's older API docs; the current pages don't show it. A failed opt-in call is logged and the send goes ahead, so the message log shows Gupshup's own answer.
*Why:* Gupshup's Meta-format "passthrough" API and callbacks are documented for partners only, not self-serve accounts. Translating Gupshup's callbacks keeps one implementation of the status and opt-out rules. None of this could be tried against a real account yet, so `docs/deploy.md` section 6 lists what to check on the first real send.

**2026-12-21: Add Sales, Finance and supplier Purchases reports from the dashboard.** The handover requests tabular reports and voucher drill-downs. Reports are available to admins. Supplier purchase vouchers use the existing Tally pairing and their own retry cursor and records. Sales and Finance use saved sale items and EMI down payments. Purchase cost, profit and lender contributions require validated Tally values and rules before reporting.

**2026-12-22: Show purchase cost and profit for phones matched by IMEI.** Requested by the developer, narrowing the "profit reports" exclusion in SPEC §4. A sold phone's cost is taken from the newest saved supplier purchase voucher, dated on or before the sale, whose item lists the same IMEI (either slot). The cost is the item's share of the voucher's invoice total divided by its quantity, so it includes GST, like recorded sale amounts, which are shares of the bill's gross total. A voucher without an invoice total, or with an item missing its value or quantity, gives no cost. Profit / loss is recorded sale amount minus cost, over matched phones only, and the brand table shows how many pieces have a cost. Accessories, phones from stock bought before the company's Sync from date, and purchases entered in Tally without IMEIs show no cost.
*Why:* IMEIs link a sale to its exact purchase without needing Tally's stock valuation, which the connector doesn't read. Both sides include GST so they compare like for like; the profit shown therefore also includes the GST owed on the margin, and supplier credit notes and brand schemes aren't deducted. Showing coverage keeps a partly costed total from looking complete. Tally's own Cost of Sales (Stock Summary → F7) remains the figure for the books.

**2026-12-22: Customer pages show finance and cash from the Tally journals that settle the customer's ledger (SPEC §3.2).** Requested by the developer. The shop bills many sales to the customer's own ledger (the bill's Party A/c), then clears that ledger with a Journal voucher: Dr Cash, Dr UPI Debtor or CARD PAYMENT DEBTOR, Dr BAJAJ FINANCE LIMITED (DEBTOR), Cr the customer, with the phone in the narration. The sale alone reads as cash ("Cash (another ledger)"), so the app couldn't say how much was financed.
- **Connector.** The Windows connector also reads Journal vouchers, read-only, with their own date cursor like supplier purchases. It sends each line's ledger, debit or credit, and amount. Journals with more than 100 lines (bulk adjustments) are left out.
- **Linking.** Each synced bill keeps its Party A/c (`tally_receipts.party_ledger`); bills synced before this get it when the connector next re-reads their day. A customer's journals are the ones crediting or debiting the Party A/c of their bills, in the same company. Only a ledger that isn't Cash, a bank, UPI or card, a lender or a finance company counts as a customer's own. A ledger used for more than one customer's bills isn't read, so payments can't show on the wrong customer.
- **Reading lines** (`src/lib/payment-split.ts`), with the current lender list each time the page opens, so adding another name fixes past journals:
  1. A lender's name or other name is finance with that lender, by the import's rule (a lender that is also a bank needs a finance word).
  2. Cash is cash.
  3. Discount and round off are shown apart.
  4. UPI, card or a bank account counts as paid by the customer. This is checked before "Debtor", which the shop also puts on "UPI Debtor" and "CARD PAYMENT DEBTOR".
  5. A ledger that looks like a finance company but isn't in the list is shown apart, not counted, with a prompt to add it.
  6. Anything else, such as a card machine company's ledger, counts as paid by the customer under its own name.
- **Unclear journals.** A journal with other ledgers on the customer's side (two customers settled at once) isn't split; its amount shows as not split. A reversal (customer's ledger debited) counts against the totals. Journals that don't balance, or arrive as conflicting versions of one revision, wait under Imports → Tally sync → Journals to review. Cancelled journals don't count.
- **Payment type isn't changed.** When the journals show a lender but the bill is recorded as cash, the page says so and links to the purchase.
*Why:* The developer asked for each customer's finance and cash to be shown correctly, and the journal is where Tally records the split (checked on 22 December 2026 against screenshots of a Journal register, two settlement journals, a sales voucher and its customer's ledger). The payment type stays as the sale says because the sale's next Tally revision would read its ledger as cash again, and a finance purchase needs EMI details from staff anyway. Business reports' lender contribution doesn't use journals yet.

**2026-12-22: The Finance report reads lenders from settlement journals.** Requested by the developer after the Finance tab showed nothing: the shop bills finance sales to the customer's own ledger, so they are recorded as cash and only the journal that clears the ledger names the lender. The report takes saved journals dated in the selected range that settle exactly one customer's ledger (the Party A/c of that customer's bills in the same company, used by no other customer), can be split, and have a lender or finance company line. Each lender line is that lender's contribution; cash, UPI, card and other lines are what the customer paid, counted once with the journal's first lender. A finance company missing from the lender list is grouped as "Not in the lender list" with its ledger names. The bill shown is the customer's latest bill on that ledger dated on or before the journal. The brand filter uses that bill's brand; search matches the customer, mobile, journal number and bill. Sales whose bill names a lender are still listed below, with their EMI down payments. Payment types aren't changed (see the entry above).
*Why:* The journal is the only record of the lender's part for these sales, and reading it at report time means adding a lender's other name in Settings fixes past months too.

**2026-12-22: Back links follow the tab's history; saves replace their form; the brand mark is the shop's own logo.** Requested by the developer after back links took users to a fixed page and lost their filters.
- **Back and Cancel links** go to the page the user came from in this tab, with its filters, tab and scroll position, using the browser's Navigation API. They step over the sign-in page, add and edit forms, and other views of the same page (such as `?saved=1`). With no such page (a new tab, a shared link, or a browser without the API) they are plain links to the page's usual parent. The label names the page they return to (`src/lib/back-target.ts`).
- **Saving a form replaces it in history**, so the browser's Back button doesn't return to a submitted form; for an offer, that could have queued it twice. One-off notices (`saved`, `done`, `queued`) clear their URL parameter after showing, so a reload doesn't repeat "Voucher redeemed, take ₹X off".
- **Adding a purchase while redeeming a voucher** returns to the redemption, which then lists the new bill.
- **Logo.** The sidebar, phone header, sign-in page and browser icon use the phone-and-house emblem from the shop's website logo (mobilegharsil.in). The full banner isn't used because it carries the GSTIN and phone number and is unreadable at icon size.
*Why:* Staff move between EMI lists, customers and vouchers all day; a back link that drops the list they were working through costs them the search each time. History is what users expect "back" to mean, and the fixed parent stays as the fallback.

**2026-12-23: The latest read of a supplier voucher wins, even when Tally kept the same revision.** Requested by the developer after profit was missing for most phones. Before this, a supplier voucher whose content changed without a new Tally revision went to review as "Conflicting versions" and stayed there until someone re-saved it in Tally, even if the next read matched the first again. Now the app saves the latest read. An older revision is still ignored, and a voucher missing its supplier, number, total, or an item's name, quantity or value still goes to review. The activity log records which details changed, with before and after values. Vouchers already held clear when the connector next re-reads their day. Sales bills and payment journals keep the stricter rule, because they change customers' records.
*Why:* On 23 December 2026, 32 of the 36 supplier vouchers on the live site were held this way. All were complete, and they covered 37 of the 117 phones sold that month. Supplier vouchers only feed admin reports, Tally is their source, and one PC reads them, so the latest read is the best record. Which detail changes isn't known yet, because the held version wasn't kept; the activity log will show it.

**2026-12-23: Supplier purchases are read from an earlier date than sales.** Requested by the developer: 79 of the 117 phones sold in December had no synced supplier voucher, probably because they were bought before the sync started on 1 December. Each company now has a supplier purchase start date, 1 April of its sync's financial year unless an admin changes it under Imports → Tally sync. It can't be later than the sales date. Changes are in the activity log.
- **No connector update.** The connector asks the server for one start date and uses it for everything, so the server gives it the supplier purchase date and drops sales and journals from before the sales date without reading or saving them. They still travel from the billing PC to the server over HTTPS.
- **Unreadable old vouchers** are passed over with a warning in the server log. Refusing one would stop the connector at that day and hold up current journals.
- **Speed.** A connector that has already caught up reads one older day per five-minute pass, so eight months takes about 20 hours with the billing PC on.
*Why:* The date the current stock was bought isn't known, and an early date covers it without anyone checking. Moving the shared date back instead would have imported months of old customer bills. The financial year start covers most stock while keeping the wait to a few shop days.

**2026-12-25: A VIP card's reward comes from the price of the customer's next phone (SPEC §3.5, §9 Q2, Q4, Q21).** This replaces the answer of 11 November, that the phone that earned the card sets its value. Chosen by the developer after the client shared the VIP card sheet the shop has been using.
- **Issue.** Any bill can get a card, one per bill, and the card shows no amount. The sheet gives cards with bills of every size.
- **Redeem.** Staff type the new phone's price before the reward, see how much to take off, then choose the bill. The price is typed because the bill may already have the reward off: a ₹40,999 phone earns ₹1,000, but its ₹39,999 bill is in the ₹750 slab. The price can't be less than the bill's amount, or more than that amount plus the reward, so it can't be typed up to reach a bigger reward.
- **Phones only** is now the default for what a card can be used on. A saved setting isn't changed.
- **Vouchers already issued in the app keep their amount**, because customers were told it. `vouchers.amount_paise` is empty until a new card is used, and `redeem_price_paise` keeps the typed price (migration `0013`).

*Why:* The sheet works the reward out from a "Next Phone Price" column, so the shop's staff and its cardholders have been told the next phone decides.

**2026-12-25: The shop's VIP card sheet is imported once (SPEC §3.8).** A third import type puts the cards already given out on bills in the app, with their own issue dates.
- **A card needs a bill in the app**, because a voucher belongs to a purchase. A row whose bill isn't there fails, and works on a later upload once it is.
- **Matching never guesses.** Bill number with the mobile number or name agreeing comes first. Mobile number, name and date can stand in for a missing or wrong bill number only when the customer has one bill that day and no other row could mean it. Families share a number, and one of their bills may not be in the app yet.
- **Unused cards aren't stored.** The app only checks that a card number isn't already in use.
- **Used cards need their redemption bill**, so the record says where the reward went.

*Why:* The client will use the app instead of the sheet. Cardholders must be able to use their cards, and a card on the wrong bill would give one customer's reward to another.

**2026-12-25: Tally sync no longer holds a changed bill because a VIP card was given with it.** It holds a change to a bill a reward was used on, and to one with an EMI plan, as before. A bill cancelled in Tally is held until its card is cancelled under Rewards; if the card was already used, it's reconciled by hand.
*Why:* Nearly every bill now gives a card, so the old rule would have held almost every correction. The card's value no longer depends on the bill it came with. Cancelling the bill is different: its card would still take money off a later phone.

**2026-12-25: Sales data shows how each sale was paid (SPEC §3.2).** Requested by the developer: the split was only in the Finance report, which leaves out sales without a lender, and on customer pages. Each sale now shows its payment type and its finance, Cash, UPI and Pine Labs amounts.
- **Where the amounts come from.** A bill made out to Cash, UPI, Pine Labs, a card or a bank was paid in full that way. A bill made out to the customer's own ledger is read from its settlement journals, whatever their date. A bill made out to a lender shows no amounts, because it doesn't say how much was the down payment.
- **Matching** uses the Finance report's rule (the ledger's latest bill dated on or before the journal), so the two reports agree on which bill a journal settles. Sales data then checks that the amounts fit. Journals adding up to more than the bill give no amounts, and nor does a part payment when the customer has several bills on that ledger. A rupee of rounding is allowed.
- **Whole bill.** Journals settle a bill, not its items, so each item of a bill shows the same amounts, marked "Whole bill". Sharing them between items would make up figures. For the same reason there are no payment totals by brand.
- **Nothing left out.** Card, bank and other payments, discounts and any unsettled part are named beside the type, so a sale's figures add up to its bill.
- **The recorded payment type isn't changed** (22 December 2026). A sale recorded as cash whose journals show a lender reads as finance here.
*Why:* A wrong amount on a sale is worse than a dash, because the admin would act on it. A repeat customer's journals name only their ledger, so the check on amounts is the only sign of which bill was paid.

**2026-12-25: A settlement slightly over its bill still counts for that bill, and journals are matched by amount first.** This corrects two rules in the entry above, after the developer saw most sales without amounts on the live site.
- **Up to 5% over the bill is shown**, with "Over the bill by" and the amount. Before, more than a rupee over gave no amounts. A larger excess still gives none, because it probably settles another bill too.
- **Amount before date.** When a journal pays exactly one of the customer's bills in full, by the same 5% allowance, it settles that bill. Otherwise the earlier rule applies: the latest bill dated on or before the journal. The Finance report uses the same rule, so the bill it shows can change for a customer with several bills.
*Why:* On the live data for 11 to 25 December 2026, 53 of 155 sales read "Unclear in Tally". Nearly all were settled for more than the bill, by up to 3.6%, mostly finance sales where the lender's amount and the down payment came to a few hundred rupees over the price. What the extra is for hasn't been confirmed with the shop. The date rule also gave a phone's journal to a smaller bill made out later the same day.

**2026-12-25: Business reports get Cash, UPI and Pine Labs tabs (SPEC §3.2).** Asked for by the client, as three separate tabs beside Sales data, Finance and Purchases. Each lists the bills paid that way with that part of the amount, and the total for the selected dates.
- **By sale date**, like Sales data, so a sale is in the same dates in every tab. It isn't a cash book: money received today for last week's sale counts under last week.
- **One row per bill**, because the amounts are for the bill. A brand filter keeps bills with an item of that brand, and still shows the bill's whole amount.
- **Held bills count when matching.** A bill in the app that Tally sync is holding for review still takes its own payment, in every report. Before, that payment could be added to the customer's other bill, as happened to one bill on the live site.
- **Bills not counted.** Each tab gives the number of bills whose payment Tally doesn't show, so its total isn't taken as complete.
*Why:* The client wants to check each kind of payment directly, without reading across the Sales data table.

**2026-12-25: A Tally bill without a buyer name is saved, and the name is added later (SPEC §3.2, §3.8).** Asked for by the developer. A bill needs a valid mobile number, which is the customer's key. It goes on the customer who has that number, or on a new one shown as "Name not added".
- **Filling the name.** Staff type it in, or it comes from a corrected or later Tally bill, a customer sheet or the VIP card sheet. Only an empty name is filled: a bill whose buyer differs from the name in the app is still held.
- **Everywhere else a name is still required**: the customer form and file imports.
- **No WhatsApp messages without a name.** Templates start with the customer's name, and a number nobody has put a name to may be wrong.
- **Five bills at most.** A number typed on many bills without a name is probably the shop's own. After five, more bills on it are held until the name is added.
- **VIP cards.** Bill number and mobile number are enough to match a card. When the bill number is wrong, mobile number and issue date match only if one bill fits.
- **Rolling back.** Once customers without a name exist, a version from before this change can fail on pages that show them. Add the names, or restore a backup, before going back to one.
*Why:* On 25 December 2026, 90 of the 128 bills held on the live site were waiting only for a buyer name, and none of the bills dated 1 to 10 December had come in. Correcting each one in Tally is slow for the shop, the mobile number already identifies the customer, and the VIP card sheet has most of the names.

**2026-12-25: Admins can move the date sales are read from (Imports → Tally sync → Read sales from).** Asked for by the developer. This replaces the choice on 23 December not to bring in older customer bills. The date was fixed when a company was paired; now it can be moved to today or any earlier date. It takes the supplier purchase date with it when it goes below that one. Changes are in the activity log.
- **No connector update.** The connector already reads and sends the older days; the server stops dropping them. A full round of older days takes about 22 hours with the billing PC on.
- **A later date keeps what's saved.** Customers can be archived, not deleted, so the form asks for confirmation before an earlier date is saved. Start with one month and check it.
- **Unreadable vouchers from before yesterday are passed over**, for sales and journals as well as supplier purchases, whatever the start date. Refusing one stopped the connector at that day on every pass, before it reached supplier purchases and journals. Those from today and yesterday are still refused, so a real fault shows on the billing PC.
- **Bills to review are grouped by reason and month**, 50 to a page, because months of older bills can hold hundreds. Bills from before the sales date aren't listed: they aren't read any more, so they can't clear.
*Why:* Cards were given on bills, and customers bought phones, before 1 December. Without those bills their cards can't be matched and their history is missing.
