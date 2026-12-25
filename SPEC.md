# SPEC: Mobile Ghar Customer, EMI & Rewards Dashboard

Version 1.3, 25 December 2026 (1.2 was 8 November, 1.1 was 6 November, 1.0 was 4 November 2026). Written by Aestheria Studio. Changes in 1.1 settle details found while building; 1.2 adds reading the client's TallyPrime sales register and importing EMI details; 1.3 describes Tally sync, bills without a buyer name and the date sales are read from. Each change is explained in `docs/decisions.md`.

This file is the source of truth for scope and rules. Where it conflicts with the client's original brief (`docs/client-brief/`), this file wins. Section 4 lists what is deliberately out of scope.

---

## 1. Summary

Mobile Ghar is a mobile phone shop in Ambikapatty, Silchar, Assam. It sells phones for cash and on finance (EMI) through lenders such as Bajaj Finance and HDB. Customer details are spread across TallyPrime, Excel sheets and paper registers. Plan for at least 30,000 customers.

This app gives the proprietor and staff one place to:

- find a customer and their phones by mobile number, IMEI, name or bill number;
- track each finance customer's EMI and send WhatsApp reminders before the due date;
- send WhatsApp offers to selected customers, with the cost shown before sending;
- issue and redeem VIP reward vouchers;
- see an activity log of vouchers, messages and staff changes.

TallyPrime stays the shop's accounting and GST billing system. The app imports data from Tally exports and Excel files. It never writes to Tally.

## 2. Users

- **Admin**: the proprietor, plus anyone he authorises. Uses a MacBook and a phone, sometimes outside the shop.
- **Staff**: counter staff doing day-to-day lookups, purchases, vouchers and reminders.

The interface is English only. WhatsApp messages can be sent in English, Hindi, Bengali or Assamese.

## 3. Scope

### 3.1 Dashboard

- A search box at the top, the same one described in 3.2.
- **EMIs due this week**: count of instalments due in the next 7 days, linking to the filtered EMI list.
- **Messages this month**: count by category (reminder, offer), estimated spend so far, and the monthly cap from 3.4.
- **Vouchers**: active, expiring within 30 days, and redeemed this month.

Every figure links to the list it was counted from.

### 3.2 Customers (CRM)

**Customer fields**

| Field | Rules |
| --- | --- |
| Name | Required when typed in or imported from a file. A Tally sync bill without a buyer name comes in without one, shown as "Name not added" until it's filled in (3.8) |
| Mobile | Required, unique, stored as E.164 (`+91XXXXXXXXXX`); the customer's key |
| Alternate mobile | Optional |
| Address | Optional |
| Date of birth | Optional |
| Message language | English, Hindi, Bengali or Assamese; default English |
| EMI reminders | Opt-in yes/no, with date and source (e.g. "signed at counter"), and the date it was withdrawn. Reminders only go to customers who agreed (3.4) |
| Offer messages | Opt-in yes/no, with date and source (e.g. "signed at counter", "replied YES") |
| Opted out | Date and keyword or reason; blocks all WhatsApp messages |
| Notes | Free text |

**Purchase fields** (a customer has many purchases)

| Field | Rules |
| --- | --- |
| Bill number | From TallyPrime; required |
| Purchase date | Required |
| Brand | From the brand list (3.7) |
| Model, variant, colour | Variant is RAM/storage, e.g. `8/128` |
| IMEI 1 | Required for phones; 15 digits, Luhn-valid, unique across all purchases |
| IMEI 2 | Optional, same rules |
| Amount | Rupees, stored in paise |
| Payment type | Cash or finance |
| Lender | Required when payment type is finance |

**Search**: one box. Ten digits or `+91` is treated as a mobile number, 15 digits as an IMEI, other text with digits and no spaces as a bill or voucher (VIP) card number, and anything else as a partial, case-insensitive name. Digits alone also match the number at the end of a bill number, so `1234` finds `MG/SIL/1234`. Results open the customer page. The Customers page also has a **Name missing** filter.

**Customer page**: profile, purchases, EMIs with schedule, paid amount and balance, vouchers, WhatsApp message history, and recent activity.

**Finance and cash** (on the customer page): for bills synced from Tally and made out to the customer's own ledger, how much a lender financed and how much the customer paid (Cash, UPI, card), as recorded in the Tally journals that settle that ledger. A ledger used for more than one customer's bills isn't read. When the journals show a lender but the bill is recorded as cash, the page says so; staff change the purchase. This shows what Tally records; checking it against lenders' payouts stays out of scope (§4).

**Payment on each sale** (Business reports → Sales data, admin only): each sale's payment type, and how much of its bill was finance, Cash, UPI and Pine Labs, as recorded in Tally. A bill made out to Cash, UPI, Pine Labs or a bank counts in full; a bill made out to the customer's own ledger is read from the journals that settle it. The amounts are for the whole bill, and card or bank payments, discounts, any unsettled part and anything settled above the bill (up to 5%) are named beside the type. When Tally doesn't show the split, or the journals don't fit the bill, the report says so and gives no amounts. The recorded payment type isn't changed.

**Cash, UPI and Pine Labs** (Business reports, a tab each, admin only): the bills in the selected dates paid fully or partly that way, how much of each, and the total. Dates are the sale's. The amounts are the ones Sales data shows, so a bill paid two ways is in both tabs with its own part in each. Each tab says how many bills aren't counted because Tally doesn't show how they were paid.

**Repeat purchases**: adding a purchase for an existing mobile number attaches it to that customer.

**List filters**: brand, lender, cash or finance, purchase date range, EMI due date range.

### 3.3 EMIs

Each finance purchase has one EMI plan:

| Field | Rules |
| --- | --- |
| Lender | Required |
| Agreement or loan number | Optional |
| Down payment | Optional |
| EMI amount | Required |
| Number of EMIs | Required: all of them, including any paid in advance (tenure in months) |
| EMIs paid in advance | Optional, default 0; fewer than the number of EMIs |
| First EMI date | Required: the first EMI due after the purchase, after any paid in advance |
| Amount paid so far | Includes EMIs paid in advance. Updated by staff or by import |
| Status | Active or closed |

Rules:

- EMIs paid in advance at the counter are instalments 1 to *A*. They count as paid, so the amount paid is never less than EMI amount × *A*, and no reminders go out for them. When a plan is added, or its terms change, without an amount paid being given, the advance EMIs are worked out for the new terms and anything paid beyond them is kept, so recorded payments and the next due date don't move.
- Instalment *n* after those is due on the first EMI date plus *n − A − 1* months, on the same day of the month. If that day doesn't exist in a month, use the month's last day. Without advance EMIs, instalment *n* is due on the first EMI date plus *n − 1* months.
- Instalments paid = amount paid ÷ EMI amount, rounded down. The next due date is the due date of the next instalment. Store it on the plan (`next_due_date`) and update it whenever the paid amount changes.
- Balance = EMI amount × number of EMIs − amount paid.
- A plan closes automatically when the balance reaches zero. Admin can also close it manually.
- The shop doesn't collect EMIs and can't see lenders' systems. The paid amount is only as accurate as what staff record or import. The UI should say when it was last updated.
- Finance purchases without EMI details, such as sales imported from Tally, are listed under EMIs → **Needs details** until staff add the details or they are imported (3.8). No reminders go out for them.

### 3.4 WhatsApp messaging

Uses the official WhatsApp Cloud API through Gupshup, a Meta Business Solution Provider, on the shop's existing WhatsApp Business number through Meta's coexistence feature (§9 question 16). The shop keeps using the WhatsApp Business app for replies. Rules, limits and prices are in `docs/whatsapp.md`.

**EMI reminders** (utility template)

- Sent automatically a set number of days before each due date: default 3 days, at 10:00 IST. Both are admin settings.
- An optional second reminder on the due date, off by default.
- A **Send reminder** button on the customer and EMI pages for manual reminders.
- No reminder or offer goes to a customer whose name isn't added yet. An offer's preview says how many are left out for that.
- At most one automatic reminder of each kind per instalment, and per due date. Manual sends are always logged.
- Only sent to customers who agreed to EMI reminders, because Meta needs opt-in before any template message, reminders included. Staff record it on the customer form (ask at every finance sale), or it comes from a consent column in an import (3.8). The app checks it when a reminder is queued, for a manual send too, and again just before sending.
- EMIs → **Needs consent** lists active plans whose customer hasn't agreed, so staff can ask them. Customers who withdrew consent aren't listed.
- Never sent to customers who have opted out, or for closed or archived plans.
- Template variables: customer name, phone model, EMI amount, due date and lender. The customer's language is used, falling back to English.
- Reminders are not blocked by the monthly cap, but they count toward the spend shown on the dashboard.

**Offers to selected customers** (marketing template, admin only)

1. **Choose customers** with filters: brand, model, lender, cash or finance, purchase date range (e.g. bought 18–30 months ago), active EMI yes or no, and language.
2. Only customers who opted in to offers and haven't opted out are included. Show how many were excluded and why.
3. **Choose an approved template.** Image or video headers and a link button are supported. Preview it with a real customer from the selection.
4. **Review cost** before sending: number of recipients, estimated cost (recipients × marketing rate × 1.18 for GST), spend so far this month and the monthly cap. Block the send if it would go over the cap.
5. **Send.** Messages are queued and paced within the daily messaging limit (3.7). Reminders are sent first.

**Delivery and opt-outs** (webhook)

- Record each message's status (sent, delivered, read or failed, with Meta's error code) against the customer and campaign.
- Watch inbound messages for opt-out keywords: default `STOP` and `UNSUBSCRIBE`, plus Hindi, Bengali and Assamese equivalents agreed in Week 1. Opt-outs take effect immediately.
- No inbox in this app. Replies are handled in the WhatsApp Business app.

**Templates**: created and approved in Meta's WhatsApp Manager. The app keeps a registry of each template's name, language, category, purpose, variables and header type, plus its name and language code in WhatsApp Manager and its body text for previews. Every template is needed in English, Hindi, Bengali and Assamese. Meta's template languages don't include Assamese, so an Assamese version is a separate template (for example `emi_reminder_as`, approved under Bengali) registered with the language Assamese (§9 question 14).

### 3.5 Rewards (VIP vouchers)

Default reward slabs from the client's brief, editable by admin:

| Next phone's price, before the reward | Reward |
| --- | --- |
| ₹10,000 – ₹19,999 | ₹500 |
| ₹20,000 – ₹39,999 | ₹750 |
| ₹40,000 – ₹79,999 | ₹1,000 |
| ₹80,000 – ₹1,09,999 | ₹1,500 |
| ₹1,10,000 – ₹1,49,999 | ₹2,000 |
| ₹1,50,000 – ₹2,00,000 | ₹3,000 |

Rules:

- **Issue**: a VIP card can be given with any bill, whatever its amount. One card per bill. Staff enter the physical card number, which must be unique. The card has no amount yet.
- **Reward**: the price of the customer's next phone, before the reward comes off, picks the slab (inclusive at both ends). A price no slab covers earns nothing. A voucher issued in the app before 25 December 2026 keeps the amount it was issued with.
- **Validity**: 6 months from issue (admin setting).
- **Redeem**: look up the card number, check it's active and in date, type the new phone's price before the reward to see what to take off, and record the redemption against the new bill. The bill can be made with or without the reward taken off, so the typed price has to be between the bill's amount and that amount plus the reward. A voucher can be used once, and never on the bill it was given with. It's for phones; the admin can allow any purchase in Settings.
- **Statuses**: active, redeemed, expired (set automatically when validity ends), or cancelled (admin only, with a reason).
- Issuing and redeeming run in a database transaction with a row lock, so a voucher can't be used twice even if two people try at once.
- Slabs are compared in whole rupees (₹19,999.50 is in the ₹10,000–₹19,999 slab). A slab can have no upper limit.
- "One voucher per bill" means per customer and bill number, since bill numbers can repeat across Tally companies. Cancelling a voucher frees its card number and its bill.
- A voucher is valid through its expiry date, inclusive, and can only be used on a purchase dated on or after the day it was issued.
- An **Expiring soon** list shows vouchers ending within 30 days.

Several rules are still open. See section 9. Keep each one a setting, not hard-coded.

### 3.6 Activity log (admin only)

- Records vouchers issued, redeemed, expired and cancelled; messages sent, with template, masked recipient and status; and changes by any user, with record, field, before and after.
- Filters: date range, user, customer and event type.
- Append-only. Nobody can edit or delete entries.

### 3.7 Users, permissions and settings

| Action | Admin | Staff |
| --- | :-: | :-: |
| View dashboard, search, view customers, purchases and EMIs | ✓ | ✓ |
| View business reports, including supplier purchase values and IMEI-matched purchase cost and profit | ✓ | — |
| Add or edit customers, purchases and EMIs; update paid amounts | ✓ | ✓ |
| Send an EMI reminder to one customer | ✓ | ✓ |
| Issue and redeem vouchers | ✓ | ✓ |
| Cancel vouchers; archive any record | ✓ | |
| Create and send offers | ✓ | |
| Run data imports | ✓ | |
| View the activity log | ✓ | |
| Change settings and manage users | ✓ | |

- Staff can also see the message log, because dashboard figures link to it. Clearing a customer's opt-out and seeing the customer page's recent activity are admin-only.
- Each person has their own login. Admin creates staff accounts, resets passwords and deactivates users, which ends their sessions immediately.
- Login attempts are rate-limited.
- There are no hard deletes. Archived records are hidden from lists but kept.

**Admin settings**: reward slabs and voucher validity; reminder days, send time and second reminder; daily messaging limit (250 before Meta business verification, 2,000 after); message prices per category and GST rate; monthly spending cap for offers; opt-out keywords; lenders; brands; template registry; users.

Seed lists:

- **Lenders**: Bajaj Finance, Chola Finance, DMI Finance, HDB Financial Services, IDFC FIRST Bank, TVS Credit.
- **Brands**: Apple, Samsung, Vivo, OPPO, Realme, Redmi, Google Pixel, Motorola, Nothing, POCO, itel, Lava.

Both lists can be added to by admin. Each entry can also have **other names** that imports recognise: a Tally ledger such as `TVS FINANCE LTD(DEBTOR)` for TVS Credit, or a code in item names such as `SM-` for Samsung. A name belongs to one entry only. The defaults come with the other names seen in the client's Tally data.

### 3.8 Data import

- Takes Excel (`.xlsx`) or CSV files exported from TallyPrime or the shop's own sheets. Column layouts are agreed in Week 1.
- **Workbooks with several sheets**: a new upload reads the sheet that fits the import best: a Tally register for the customers import, or else the sheet with the most recognised columns. A sheet that can't be read, or has no data rows, is passed over. The admin can read another sheet before the dry run, which clears the column choices.
- **Steps**: upload the file, map its columns (mappings are saved for next time), run a dry run, confirm, then import.
- **Dry run**: shows new, updated, skipped and failed rows, with row numbers and reasons.
- **Matching**: customers by normalised mobile number; purchases by bill number and IMEI. An IMEI is never duplicated.
- Running an import again updates existing records rather than duplicating them.
- **Consent columns** (EMI reminder consent, offers consent), in either import type: a Yes records the consent, with the time of the import and the source "Imported from a sheet". A No or a blank changes nothing, so an old sheet can't undo consent given since. Nor does an import add back consent the customer withdrew in the app (unticked on their page, or offers stopped in WhatsApp); the report says so, and staff tick it again if the customer agrees again. STOP stops everything. The EMI details import records consent for the customer with the row's mobile number, or else the purchase the row names, even on a row it skips. The report notes a value that is neither Yes nor No, a row whose customer can't be found, and an archived customer.
- Each import is recorded with file name, user, time and counts. Uploaded files are deleted once the import finishes.
- **TallyPrime sales register.** The "TAX INVOICE Register", exported with item details and IMEIs as the client's sample is, is recognised and read as it comes. Each bill spans a bill row, item rows and IMEI rows. The import takes:
  - the bill number, date and buyer's name;
  - the mobile number and, when written there, the date of birth (`DOB.12/03/1990`), from the buyer's address, leaving the rest as the address;
  - one purchase per item line, or per phone when a line has several, with the bill's gross total (with GST, after discount) shared between items by value;
  - cash or finance and the lender from the ledger ("Particulars"): a lender's name or other name means finance, Cash or a bank account means cash, and an unknown finance company fails the row. The dry run lists each ledger with how it was read;
  - the brand from the item name (names and other names), the RAM/storage variant from the item name, and the item name as the model.

  Cancelled bills, and sales to a business with a GSTIN and no mobile number, are skipped with the reason. The report shows each row's spreadsheet row and bill number. A register needs its Gross Total and Value columns and its item lines.
- **EMI details and paid amounts** (second import type): adds EMI plans to finance purchases already in the app, or updates their terms and the amount paid. Each row is matched to a purchase by agreement number, IMEI or bill number; the customer's mobile is used only when the row has none of those and the customer has one finance purchase. For lender reports or a sheet typed by staff. Rows for cash sales (when the file has a sale type column), and rows without EMI details yet, are skipped with the reason. A down payment or agreement number alone isn't EMI details, but it updates a plan that exists.
- **The shop's sales sheet** (the client's template, "ENTRY": one sale per row below a title block). Its column names are recognised by both import types, including EMIs paid in advance. It brings the shop's existing records in once, when the shop starts using the app: through the EMI details import, after the Tally registers for the same period have brought in the sales. After that the shop doesn't keep the sheet; staff record sales, EMI details, payments and consent in the app (§9 Q6). A brand of "Others" leaves the brand empty, or takes it from the model name. A finance company of "Other Finance" fails the row, because reminders name the company. The VIP customer ID isn't matched automatically. Its consent columns are read as above. The cost, profit, delivery and follow-up columns aren't imported, and nor is "EMI Paid Through Date". So a plan brought in this way counts only its EMIs paid in advance as paid: an older one shows as overdue, and gets no automatic reminders, until staff record what has been paid.
- **VIP cards already given out** (third import type): the shop's VIP card sheet, brought in when the shop stops keeping it. After that staff issue and redeem cards in the app.
  - Only cards given out are imported. The sheet lists every pre-printed card; those still in the box are left out, and the page says how many.
  - A card needs its bill to be in the app already. It's matched by bill number, with the mobile number or the name agreeing. For a customer without a name in the app, the mobile number must agree, and the sheet's name is then added to their record. When the bill number is missing, not in the app or another customer's, the card can be matched by mobile number, name and issue date instead (mobile number and date if the app has no name), but only if the customer has exactly one bill that day and no other row could mean it. Otherwise the row fails and says why. The report notes every match that wasn't by bill number and mobile number.
  - A card keeps its issue date, and its validity runs from then. Cards whose validity has ended expire that night.
  - A card marked as redeemed needs the bill it was used on and the next phone's price. The sheet's own reward, expiry and status columns aren't read.
  - A card already in the app is skipped, and so is one the admin cancelled on that bill. A second card for a bill, or a card already on another customer's bill, fails.
- **Tally sync** (Imports → Tally sync, admin only). A small Windows program on the billing PC reads sales, supplier purchases and payment journals from TallyPrime and sends them to the app every five minutes. It never writes to Tally. Setup and recovery are in `docs/tally-sync.md`.
  - **Read sales from**: the first date sales, and the journals that settle them, are saved from. An admin can move it, to today or earlier. An earlier date brings in older bills over the following hours. A later date stops reading older bills and keeps those already saved. Supplier purchases have their own date, never later than this one.
  - **A bill without a buyer name** is saved if it has a valid mobile number: on the customer who has that number, or on a new customer without a name. The name is filled in by staff, by a corrected or later bill, or by an imported sheet. None of the last three replaces a name that's already there.
  - **A number that may be the shop's own**: once a customer without a name has five bills, further bills on that number wait for review until the name is added.
  - **Bills to review**: a bill the app can't save safely is held with its reason, grouped by reason and month. It clears by itself once it's corrected and read again.
  - **Unreadable vouchers** from before yesterday are passed over with a warning in the server log. One from today or yesterday stops that pass, so the billing PC shows the problem.

### 3.9 Backups and handover

- Vultr's automatic backups, set to daily, plus a nightly `pg_dump` to off-site object storage kept for 30 days. A restore must be tested before handover.
- Handover includes:
  - the app deployed on a subdomain of the client's domain;
  - a training session;
  - a short user guide in plain language (`docs/user-guide.md`);
  - the source code, a database dump and all credentials.

## 4. Out of scope (quote separately if asked)

- Writing anything to Tally. (Reading from it automatically was out of scope at first; it was added later, see 3.8 and `docs/decisions.md`.)
- Stock and inventory, supplier payments and due dates, finance settlement reconciliation, profit reports beyond the IMEI-matched purchase cost and profit in Business reports (`docs/decisions.md`, 2026-12-22).
- GST billing or invoicing, which stays in TallyPrime.
- A Hindi, Bengali or Assamese interface (messages can still use those languages).
- SMS (DLT), RCS, Click-to-WhatsApp ads, and exporting customer groups for Meta ads.
- Posting to a WhatsApp Channel or Community. There's no API for this; the shop posts by hand.
- A WhatsApp inbox in the dashboard.
- CSV or Excel exports.
- Typing in paper records; designing or printing voucher cards.

## 5. Data model (starting point)

Money is integer paise. Times are UTC `timestamptz`. Due dates and other calendar days are `date`. Every table has `id`, `created_at` and `updated_at`, except the append-only or derived tables `audit_log`, `login_attempts`, `inbound_events` and `purchase_imeis`. Records users can archive also have `archived_at`. As built (migrations in `drizzle/`):

```
users             name, username (unique), email (placeholder), role (admin|staff), active
                  (Better Auth's table; sessions, accounts and verifications sit beside it,
                  and accounts.password holds the argon2id hash)
login_attempts    username, ip, success                         (sign-in rate limits)
customers         name (empty until added), mobile (unique), alt_mobile, address, dob,
                  language (en|hi|bn|as), reminders_opt_in, reminders_opt_in_at, reminders_opt_in_source,
                  reminders_withdrawn_at, offers_opt_in, offers_opt_in_at, offers_opt_in_source, offers_withdrawn_at,
                  opted_out_at, opt_out_reason, notes, source (manual|import), import_id, created_by
lenders           name (unique), aliases (other names, text[]), active
brands            name (unique), aliases (other names, text[]), active
purchases         customer_id, bill_no, purchase_date, brand_id, model, variant, colour, is_phone,
                  imei1 (unique), imei2 (unique, null), amount_paise, payment_type (cash|finance),
                  lender_id (null), source (manual|import), import_id (null), created_by
purchase_imeis    imei (primary key), purchase_id, slot          (kept by a trigger: an IMEI is
                                                                 unique across both slots)
emi_plans         purchase_id (unique), lender_id, agreement_no, down_payment_paise,
                  emi_amount_paise, tenure_months, advance_emis, first_due_date, paid_amount_paise,
                  paid_updated_at, paid_updated_by, next_due_date, status (active|closed),
                  closed_at, closed_by, close_reason
emi_reminders     emi_plan_id, instalment_no, due_date, kind (first|second|manual), message_id, created_by
                  unique (emi_plan_id, instalment_no, kind) where kind <> 'manual'
reward_slabs      min_paise, max_paise (null = no upper limit), reward_paise, active
vouchers          customer_id, issue_purchase_id, issue_bill_no, card_no,
                  amount_paise (null until used), redeem_price_paise, issued_at,
                  expires_on (last valid day), status (active|redeemed|expired|cancelled),
                  redeemed_purchase_id, redeemed_at, expired_at, cancelled_at, cancelled_reason,
                  cancelled_by, issued_by, redeemed_by
                  unique card_no, issue_purchase_id and (customer_id, issue_bill_no)
                  among vouchers that aren't cancelled
message_templates name (shared by a template's language versions), language, meta_name,
                  meta_language_code, category (utility|marketing), purpose (emi_reminder|offer),
                  body, variables (jsonb), header_type (none|image|video), button_text, active
campaigns         name, template_name, filters (jsonb), params (jsonb), recipient_count,
                  excluded_counts (jsonb), est_cost_paise, status (draft|queued|sending|done|cancelled),
                  created_by, sent_at, completed_at, cancelled_at, cancelled_by
messages          customer_id, template_id, campaign_id (null), emi_plan_id (null), category,
                  to_mobile, language, params (jsonb), wamid (unique),
                  status (queued|sent|delivered|read|failed|skipped), error_code, error_title,
                  est_cost_paise, send_mode (dry_run|allowlist|live), attempts, next_attempt_at,
                  created_by, sent_at, delivered_at, read_at, failed_at
inbound_events    wamid (unique), customer_id (null), from_mobile, received_at, is_opt_out,
                  is_opt_in, keyword                              (message text isn't stored)
settings          key (unique), value (jsonb), updated_by
audit_log         actor_id (null = system), action, entity, entity_id, customer_id,
                  before (jsonb), after (jsonb)                   (UPDATE and DELETE are refused)
import_jobs       kind (customers|emi_payments = EMI details and paid amounts|vip_cards), file_name, file_size, file_data (deleted when
                  done), sheet_name, headers, row_count, mapping (jsonb), status, counts (jsonb),
                  report (jsonb), error_message, created_by, checked_at, started_at, finished_at
```

Indexes: `customers.mobile`; a trigram index on `customers.name` (`pg_trgm`) for partial search; `purchases.imei1`, `purchases.imei2` and `purchases.bill_no`, plus the number at the end of `bill_no` without leading zeros; `emi_plans.next_due_date` where the plan is active and not archived; `vouchers.expires_on` where status is active; queued messages by category; `audit_log` by time, entity, customer, actor and action.

## 6. Validation rules

- **Mobile**: remove spaces and dashes. Accept a 10-digit Indian mobile starting with 6–9, optionally prefixed with `+91`, `91` or `0`. Store as `+91XXXXXXXXXX` and reject anything else.
- **IMEI**: exactly 15 digits with a valid Luhn check digit. Display it in groups for readability (`35 209900 176148 1`) but store it without spaces.
- **Money**: amounts are entered and shown in rupees, stored as integer paise, and displayed with Indian grouping (`₹1,09,999`).
- **Dates**: business logic and display use `Asia/Kolkata`.
- **Slab lookup**: the first active slab where min ≤ the next phone's price ≤ max. If no slab matches, the card takes nothing off that phone and stays active.

## 7. Screens

1. Sign in
2. Dashboard, with search
3. Customers: list with filters, customer page, add or edit customer, add purchase (with an EMI section for finance)
4. EMIs: due this week, all active plans, finance purchases that need EMI details, customers who need to agree to reminders, update paid amount, send reminder
5. Messages: offers list, new offer (choose customers, template, preview and cost, send), message log
6. Rewards: issue voucher (from a purchase), redeem voucher (by card number), voucher list by status
7. Activity (admin)
8. Imports (admin)
9. Settings (admin)

**UI direction**

This is a counter tool. The two jobs it must do fastest are "find this customer" and "look up this IMEI".

- Search and the customer page are designed for a phone first. Offers, imports and settings are designed for a laptop.
- Large, legible numbers, plain-English labels, and clear empty and error states.
- Carry the proposal's look: soft grey-green surfaces with a muted teal accent (`#2F8C84`), so the app feels related to what the client approved.

## 8. Infrastructure and running costs

Prices were checked in November 2026. Re-check them before buying anything.

- **Server**: Vultr Cloud Compute (Regular Performance), 1 vCPU / 1 GB RAM / 25 GB SSD, $5 a month, in India (Delhi NCR; Mumbai and Bangalore also work). Automatic backups add 20% ($1). That comes to about ₹670 a month including 18% GST, at roughly ₹95 to the dollar. If 1 GB is too small, the 2 GB plan costs about twice as much.
- **Database**: Postgres on the same server. Caddy provides HTTPS on the client's subdomain.
- **Off-site backups**: a nightly `pg_dump` to object storage such as Backblaze B2 or Cloudflare R2. At this data size it costs a few rupees a month.
- **WhatsApp**: Meta's per-message charges, passed on at cost by Gupshup, which adds $0.001 for each message sent or received and 6% on marketing messages (checked 8 November 2026). For Meta's charges, for example, 300 EMI reminders a month cost about ₹40, and 30,000 cost about ₹4,070. Details are in `docs/whatsapp.md`.
- **Account ownership**: the Vultr account, Gupshup account, Meta Business portfolio and domain DNS belong to Mobile Ghar. Aestheria Studio is added as a user or team member.

## 9. Open questions (settle in Week 1)

Build with the defaults below and keep each one a setting.

| # | Question | Default until answered |
| --- | --- | --- |
| 1 | Is a voucher earned per bill, or on a customer's total purchases? | Per bill |
| 2 | What happens below ₹10,000 or above ₹2,00,000? | Any bill can get a card. A next phone below ₹10,000 earns nothing, and one above ₹2,00,000 earns ₹3,000. The client's sheet (25 December 2026) stops at ₹2,00,000; whether to drop the last slab is still open, and the admin can remove it in Settings |
| 3 | Do finance purchases earn vouchers? Is the amount before or after discount? | Yes; after discount |
| 4 | Can a voucher be redeemed on any purchase, or only on a phone? The client's brief says "next eligible phone purchase"; the latest discussion said anything in the shop. | Only a phone (25 December 2026), because the reward comes from the next phone's price (Q21). The admin can allow any purchase in Settings |
| 5 | Are voucher card numbers pre-printed, or generated by the app? Is the VIP card the same card? | Answered. The client's template (11 November 2026) has pre-printed cards numbered like `MG-0001`, with a QR code of the number; staff enter the number. The client (12 November 2026): a phone bought in a price band gets that band's VIP card, and the client sets the bands. These are the reward slabs (3.5), which admin can edit, and each qualifying bill already gets its own card, recorded on its voucher. Customers no longer have a separate VIP card number (removed 12 November 2026): a customer's cards are on their vouchers, and search finds them there |
| 6 | How will "amount paid so far" be kept up to date: per payment, or by periodic import? | Answered (12 November 2026): staff update it in the app. From go-live the app is the shop's main record and the shop stops keeping its sales sheet, so there's no periodic import. An import still takes an amount paid when a file has one |
| 7 | Which of the 13 Tally company data sets matter? Which fields do the exports actually contain (IMEI, mobile)? | Partly answered by the first sample (8 November 2026): the Silchar sales register has the IMEI (one per phone) and the mobile, typed into the buyer's address, but no EMI details. Import every company's register in that format, one month per file; which companies is still open |
| 8 | Is Meta business verification done? Who owns the Meta Business portfolio? | Assume not verified; daily limit 250 |
| 9 | Exact reminder wording, and approval from lenders to send reminders | Informational dealer reminder, not a collection notice |
| 10 | How is existing customers' consent for offers recorded? | Everyone starts as not opted in; opt-in is captured at the counter or from a "YES" reply, or imported from a consent column in the shop's sheet (3.8) |
| 11 | Subdomain name and DNS access | e.g. `app.<client-domain>` |
| 12 | Number of staff accounts, and who gets admin | Proprietor is admin |
| 13 | Was the cost preview and monthly cap promised to the client? | Build it; it's small |
| 14 | Meta's template languages don't include Assamese. Will Meta approve Assamese text under Bengali (`bn`)? | Register Assamese versions as separate templates under `bn`; customers without a version in their language get English |
| 15 | How much should the monthly spending cap for offers be? | ₹1,000 (Settings) |
| 16 | Meta's coexistence guide (checked 6 November 2026) only lets Solution Partners and Tech Providers connect an existing WhatsApp Business app number to the Cloud API. Do we become a Tech Provider, go through a partner (BSP), or send from a new number? | Answered (18 November 2026): through Gupshup's self-serve WhatsApp API, a BSP that supports coexistence, on the shop's existing number. The app sends through Gupshup and reads its delivery reports and replies; sending through Meta directly stays available for testing with Meta's test number |
| 17 | Where do EMI details for existing finance customers come from, since Tally has none? Can the shop export them from the Bajaj, TVS and Chola dealer portals? | Answered (11 November 2026): the shop has them written down for some customers, in its sales sheet, which is imported once as EMI details when the shop starts using the app (3.8). From then on staff enter EMI details in the app at the sale (12 November 2026), and add any that are missing from EMIs → Needs details |
| 18 | Should sales to other shops (a GSTIN and no mobile) be imported? | Skipped, with the reason in the report |
| 19 | Should accessories sold on a phone's bill be imported? | Yes, as purchases without an IMEI, with their share of the bill |
| 20 | Which message language should imported customers get? Silchar customers mostly speak Bengali. | English (the 3.2 default); staff change it per customer |
| 21 | The client's VIP card register works the reward out from the "next phone price". Is a voucher's value based on the phone that earned it, or the next one? | The next one, as 3.5 says (25 December 2026). The client's answer on 11 November was the phone that earned it, but the VIP sheet the shop has been using since works from the next phone's price, and the developer chose to follow the sheet |
| 22 | When EMIs are paid in advance, is the number of EMIs the total or only what's left? | Answered (11 November 2026): the total, including those paid in advance (3.3) |
| 23 | When EMIs are paid in advance, is the "First EMI Due Date" in the shop's sheet the first EMI after those, or the first one they covered? | Answered (12 November 2026): the date of the first EMI the customer pays after those, as 3.3 says |
| 24 | The shop's sheet records consent to EMI reminders and to offers. Should the app import them, and should reminders need consent? | Answered (12 November 2026): yes to both. Reminders go only to customers who agreed (3.4), recorded on the customer form or imported from the sheet's consent columns (3.8). Existing customers get none until their consent is recorded; EMIs → Needs consent lists them |

## 10. Milestones and acceptance

| Week | Work | Done when |
| --- | --- | --- |
| 1 | Kick-off: sample data, reward rules, screens; scaffold, schema, auth | Client confirms screens and answers most of section 9; app runs locally with seed data |
| 2–3 | Dashboard, customers, EMIs, rewards, activity, imports, WhatsApp | First working demo to the client at the end of week 3 |
| 4 | Import real data, fixes, deploy, backups, handover | Handover by end of November 2026 |
| After 4 | Live testing, staff training, go-live | 15 days of free bug fixes start at go-live |

**Demo checklist (end of week 3)**

- [ ] Admin and staff sign in, and the permissions in 3.7 hold, including on the server.
- [ ] A sample Excel file imports with a correct dry-run report, and re-importing doesn't create duplicates.
- [ ] Search by mobile, IMEI, name and bill number each return results in under a second with 30,000 seeded customers.
- [ ] EMI schedule, next due date and balance are correct, including month-end due dates.
- [ ] Reminders schedule correctly, and one test reminder reaches an allow-listed number with its status recorded.
- [ ] VIP cards issue with any bill, and the next phone's price sets the reward by slab. Expired, used, duplicate and same-bill redemptions are all blocked.
- [ ] The offer flow shows recipients, exclusions and cost, and the cap blocks overspending.
- [ ] The activity log shows the changes made during the demo.
- [ ] Everything works on a 360 px wide phone screen.

**Handover checklist (week 4)**

- [ ] Deployed on the client's subdomain with HTTPS.
- [ ] Daily and off-site backups are running, and a restore has been tested.
- [ ] Real data imported, with discrepancies listed for the client.
- [ ] Templates approved in all four languages, and the daily limit set to match Meta's tier.
- [ ] User guide written; credentials, source code and a database dump handed to the client.
