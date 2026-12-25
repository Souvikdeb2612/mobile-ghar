# Plan: brand stock, suppliers and supplier dues

25 December 2026. **Status: proposed. Only the Tally check in section 3 is written; no feature is built, and `SPEC.md` is unchanged.** The SPEC wording is in section 7 and goes in with the first commit that builds this.

## 1. What the admin gets

Two new tabs in Business reports, and one new page:

- **Stock**: pieces in stock now, by brand. Selecting a brand lists its items with pieces, Tally stock group and stock value.
- **Supplier dues**: every supplier, what the shop owes each one now, and the total. A supplier paid more than their bills shows as **Advance**, apart from the total owed.
- **Supplier page**: one supplier's balance, their purchase vouchers already in the app and, if the shop's Tally has them, unpaid bills with due dates.

These show Tally's figures as they stand, so the From and To dates don't apply. Each tab says when Tally was last read.

**How it works:** the connector asks Tally for its own closing balances, instead of the app adding up vouchers. The app can't work these out itself: it has no opening stock or balances and no payment vouchers, and it holds purchases from an earlier date than sales.

## 2. Decisions needed

Each has a default, which I'll build unless you say otherwise.

| # | Question | Default |
| --- | --- | --- |
| 1 | SPEC §4 says stock and supplier payments are quoted separately. Is that settled with the client? | None. Needs your yes before building |
| 2 | Who can see these tabs? | Admin only, like the other reports |
| 3 | Does "party" mean suppliers only? | Yes: ledgers under Sundry Creditors. Customers and finance companies who owe the shop stay out; that is finance settlement reconciliation, still out of scope |
| 4 | Should stock value show, or only pieces? | Show it only if it matches Tally's Stock Summary in the check below. It depends on the valuation method set in Tally, which hasn't been verified (`docs/decisions.md`, 21 December 2026) |

## 3. First, check the shop's Tally

Do this before writing any feature code, because the answers change what gets built. The script is [`connector/tally-check.ps1`](../../connector/tally-check.ps1), run once on the billing PC. It only reads: it changes nothing in Tally, saves no file and sends nothing over the internet.

**To run it**, at a quiet time, since Tally may pause while it answers:

1. Copy `tally-check.ps1` to the billing PC, by pen drive or Google Drive.
2. Open the shop's company in TallyPrime.
3. Right-click the file and choose **Run with PowerShell**. If Windows blocks it, don't change any security setting; send back the message.
4. The script shows figures and asks whether each one matches Tally. Have three model names, one brand and three suppliers ready, including one paid in advance if there is one. Press Enter to skip a question.
5. Ask the owner whether every supplier payment is entered in Tally.
6. Copy the part between the two green lines and send it back. It has no names or amounts. Those are above the green line and stay in the shop.

If the shop uses more than one company, run it once for each.

| Check | If it fails |
| --- | --- |
| Pieces for three known models match Tally's Stock Summary | Stop. Find out why before building Stock |
| Balances for three known suppliers match their ledgers, including one with an advance if there is one | Stop. Find out why before building Supplier dues |
| Payments to suppliers are entered in Tally regularly (ask the owner) | Dues would read too high. Tell the owner before building |
| Suppliers' ledgers are all under Sundry Creditors | List the other groups and read those too |
| Bill-by-bill balances are switched on for suppliers | Leave out unpaid bills and due dates; show one balance per supplier |
| Stock value matches Stock Summary | Show pieces only |
| Tally marks IMEI-tracked items in a way that separates phones from accessories | Show one count per brand, with the stock group beside each item |
| How long each request takes, and whether billing freezes meanwhile | Read less often, or outside shop hours |
| How many items and suppliers there are | If a list is over the 1 MB request limit, send it in numbered parts |

What Tally's documentation settles, and what only the real PC can:

| Needed | Status |
| --- | --- |
| Limit ledgers to a group and its sub-groups (`Child Of`, `Belongs To`) | [Documented](https://help.tallysolutions.com/collection-definition-attributes/) |
| Supplier balance and its sign | [Tally's sample](https://help.tallysolutions.com/wp-content/uploads/2025/11/Ledger-Collection-Response.docx) has suppliers both positive (owed) and negative (advance). It is JSON; confirm the XML matches |
| Stock item name and closing quantity | Documented as fields, but not how they look in XML |
| Stock value, bill-by-bill flag | Not found in the pages I read |
| Unpaid bills | The [bill list exists](https://help.tallysolutions.com/article/DeveloperReference/faq/6631.html); its date, due date and balance fields aren't listed |
| The request's end date sets the date of the balance | Not found in the pages I read |

## 4. Build steps

The connector is installed by hand on the billing PC, so it gets **one** update covering everything. The server decides which parts are on.

1. **Connector and storage.** Read stock, supplier balances and unpaid bills; save them; show their status on the Tally sync page.
2. **Stock tab.**
3. **Supplier dues tab and supplier page.**
4. **Unpaid bills and due dates**, only if the check found bill-by-bill balances.
5. **Release and compare with Tally** (section 8).

### Rules

- **Latest list only.** Each read replaces the company's previous list in one transaction. A failed or partial read changes nothing, and the tab keeps the last good list with its time.
- **An empty reply isn't "no stock".** The connector also sends how many items or suppliers Tally returned. If that is zero and the app already has a list, the list is kept and the sync page says so.
- **Every 30 minutes, not five.** The server asks for balances only when the last ones are 30 minutes old, so the interval can change without touching the billing PC. A failed read is retried on the next five-minute pass.
- **Bills come first.** Balances are read after sales, purchases and journals, so a problem with them can't hold up billing data.
- **Keep the sign.** The connector's `number()` drops the minus sign from amounts. Balances need a reader that keeps it, or an advance would show as money owed.
- **Brand** comes from the item name, as in Purchases, then from the Tally stock group, otherwise "Unassigned". It is matched when the page opens, so adding a brand's other name in Settings corrects it at once.
- **Stock below zero** is shown and marked "Below zero in Tally". It usually means a purchase hasn't been entered.
- **The ledger balance is the amount owed.** Unpaid bills only explain it. Any difference shows as "Not linked to a bill".
- **Due dates come from Tally.** A bill without one says "No due date"; the app doesn't guess. Overdue means due before today in India.
- **Several companies.** Totals cover all connected companies, with a company filter when there is more than one. Disconnected companies are left out.
- **Old data is obvious.** A list more than a day old shows a warning naming the company and the last read.
- **No audit row per read.** These are copies of Tally's figures that nobody edits here, and a row every 30 minutes would bury real activity. Record this in `docs/decisions.md`.

### Not included

Paying suppliers or recording payments in the app, payment history, due-date reminders, low-stock alerts, stock on past dates, stock by godown, a list of IMEIs in stock, exports, and anything written to Tally.

## 5. Schema

One migration, with the next free number, made with `npm run db:generate`.

| Table | Columns |
| --- | --- |
| `tally_sources` (add) | `last_stock_sync_at`, `last_supplier_sync_at`, `last_supplier_bill_sync_at` |
| `tally_stock_items` | `source_id`, `name`, `stock_group`, `unit`, `quantity` (numeric, can be negative), `value_paise` (bigint, null). Unique on source and name |
| `tally_suppliers` | `source_id`, `guid`, `name`, `ledger_group`, `balance_paise` (bigint; positive = owed), `bill_wise`, `in_tally`. Unique on source and guid |
| `tally_supplier_bills` | `source_id`, `supplier_id`, `reference`, `bill_date`, `due_date` (null), `balance_paise` (bigint) |

- **`bigint`, not the usual `integer`:** an `integer` of paise stops at about ₹2.14 crore, which a supplier balance or stock value could pass.
- **Suppliers are updated in place** by Tally's ID, so a supplier page's address survives a rename. One missing from Tally is marked `in_tally = false` and hidden. Stock items and unpaid bills are replaced outright.
- **Items with no stock aren't sent.** Suppliers with a zero balance are, so the list is complete.
- No supplier phone numbers, addresses, GSTINs or bank details are read.

## 6. Files and tests

| File | Change |
| --- | --- |
| `connector/tally.py` | Three export requests, readers that keep the sign, and a send step after journals |
| `src/app/api/tally/sync/route.ts` | Tell the connector which balances are due |
| `src/server/tally/sync.ts` | Validate the new lists and hand them to the new file. `changeKey` also clears the new times |
| `src/server/tally/balances.ts` (new) | Save a list in one transaction |
| `src/server/db/schema.ts`, `drizzle/` | Section 5 |
| `src/server/services/stock-report.ts`, `supplier-dues.ts` (new) | Queries for the tabs and the supplier page |
| `src/lib/supplier-dues.ts` (new) | Owed, advance, overdue and "Not linked to a bill" |
| `src/app/(app)/reports/page.tsx` | Two tabs, without the date fields. The tables go in their own files, as this one is already long |
| `src/app/(app)/reports/stock.tsx`, `supplier-dues.tsx`, `suppliers/[id]/page.tsx` (new) | The screens |
| `src/app/(app)/imports/tally/page.tsx` | Last read, counts and problems for each list |
| `docs/tally-sync.md`, `docs/user-guide.md`, `docs/decisions.md`, `SPEC.md`, `CLAUDE.md` | Describe it |

An old connector ignores the new request, and a new connector does nothing extra with an old server, so either can be updated first. Until the connector is updated, the tabs say to install the latest one.

**Tests**, all with made-up data:

- **Connector:** requests are read-only and limited to the company; quantities such as `5 Nos.` and `-2 Nos.`; owed and advance balances; the wrong company is refused; a failure in balances leaves sales, purchases and journals synced.
- **Unit:** owed and advance totals, overdue at the day boundary in India, bills that don't add up to the balance, brand from the name and then the group.
- **Database:** a new list replaces the old one; a bad row or an empty reply changes nothing; two companies stay apart; a revoked key is refused; a renamed supplier keeps its page; amounts over ₹2.14 crore; the 30-minute rule.
- **Permissions:** staff can't open either tab or the supplier page.
- **Browser:** both tabs and the supplier page at 360 px and on a laptop, including empty, old-data and "install the connector" states.

## 7. Proposed SPEC changes

**New §3.10, Stock and supplier dues (admin only)**

> Business reports show the latest stock and supplier balances read from TallyPrime by the Windows connector. The app doesn't calculate or change them.
>
> - **Stock**: pieces in stock by brand, and by item within a brand. The brand comes from the item name, then the Tally stock group. Stock below zero in Tally is marked.
> - **Supplier dues**: each supplier under Sundry Creditors and the closing balance of their ledger. A credit balance is what the shop owes; a debit balance is an advance and isn't taken off the total owed.
> - **Supplier page**: the balance, the supplier's synced purchase vouchers and, where Tally keeps balances bill by bill, unpaid bills with Tally's due dates. An amount Tally doesn't link to a bill is shown as such.
> - Each list shows when it was read, and warns when it is more than a day old.

If the check passes, add to **Stock**: "with the stock value from Tally". If bill-by-bill balances are off, drop unpaid bills from **Supplier page**.

**§3.7, permissions row**

> View business reports, including supplier purchase values, IMEI-matched purchase cost and profit, **stock, and supplier dues**

**§4, second bullet**

> Stock **management (adjustments, transfers, reordering and alerts), paying suppliers or recording supplier payments,** finance settlement reconciliation, profit reports beyond the IMEI-matched purchase cost and profit in Business reports (`docs/decisions.md`, 2026-12-22). **Showing Tally's stock and supplier balances is in scope (§3.10).**

**§5:** add the three tables and new columns from section 5. The existing `tally_*` tables aren't listed there either, so add them at the same time.

**§7:** add "Business reports (admin)", which is missing from the screen list.

**§9, new open questions**

| # | Question | Default until answered |
| --- | --- | --- |
| 25 | Does the shop enter every supplier payment in Tally, and keep suppliers' balances bill by bill? | Show one balance per supplier, without due dates |
| 26 | Should counter staff see stock, without values? | No, admin only |

## 8. Done when

- Lint, type, unit, database, connector and browser tests pass.
- On the live site, with billing paused for a minute so the figures don't move:
  - pieces for three models and one whole brand match Tally's Stock Summary;
  - three suppliers' balances match their ledgers, including an advance if there is one;
  - total owed minus total advances matches Tally's closing balance for Sundry Creditors;
  - one supplier's unpaid bills match Tally, if they are included.
- Staff at the billing PC notice no slowdown while balances are read.
- The owner has been told that dues are only as correct as the payments entered in Tally.
