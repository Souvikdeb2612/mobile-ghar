# Sangramjit · Connect Tally at Mobile Ghar

Use the shop’s **Windows billing PC** and its normal Windows login. Ask the cashier to show you which company they open to make a bill. No project setup or Excel export required.

1. Open that company in TallyPrime. Under **F1 → Help → Settings → Connectivity → Client/Server Configuration**, leave HTTP Server or Both enabled on **9000**. Keep the port private. No internet port forwarding.
2. On that PC sign in to [Mobile Ghar → Imports → Tally sync](https://mobileghar.aestheria.xyz/imports/tally) as admin. Select **Download Windows connector**. Open **MobileGharSync.exe**.
3. On the dashboard enter the company name exactly as Tally displays it. Leave **Sync from** on today unless the owner wants older bills. It can be moved later. Select **Create key → Copy key**.
4. Paste the key into Mobile Ghar Sync and select **Connect**. Repeat for each additional open company. Keep keys private. Sign out of the dashboard when done.
5. Leave Tally and the company open. Close the connector window. Staff keep billing as usual. Sync runs at sign-in and every five minutes while that Windows user is signed in.

**What to look for** — Refresh Tally sync. Last contact means the PC reached the dashboard. Synced counts saved invoices. If a normal sale is missing, open **Bills to review** or reopen the connector for its status. A contact timestamp alone does not confirm a bill was imported.

## Updating an existing billing PC

On a PC with an older connector, do this once under the same Windows login.

1. Download the current **Windows connector** from **Imports → Tally sync**. Save it to Downloads.
2. Wait for the current sync to finish. Close the old window and end the old **MobileGharSync.exe** processes in Task Manager. Closing the window alone leaves sync running.
3. Run the downloaded file and click **Install update**. This keeps the saved connections and progress, starts the background sync again and needs no new key. If this button is missing, check the Windows login. Leave **Remove all connections** alone.
4. Keep Tally and the company open. Check the connector status and the dashboard's last contact.

The connector checks after its first sync pass and then about once an hour while running. A dashboard-only change skips the download. A verified update takes effect between passes. Reopen the window to see the new build. If an update check fails, sync continues and retries later. If a new worker exits with an error, the launcher goes back to the previous working build. Tell the developer if the rollback message persists.

## Business reports

- Admins can open **Dashboard → Business reports**. The shared date and search filters apply to Sales, Finance and Purchases. Select a brand or finance provider to drill down, then select an invoice to see its details.
- After installing the matching Windows connector, supplier purchase vouchers start catching up from 1 April of the financial year of the company's **Sync from** date, so phones already in stock have a purchase cost. To change it, use **Imports → Tally sync → Read supplier purchases from**; nothing needs installing on the billing PC. Sales and journals are saved from **Read sales from**, on the same page (see below). **Imports → Tally sync** shows supplier purchase contact, saved vouchers and review reasons separately. Verify a known supplier voucher by comparing its supplier reference, item quantities, item values and invoice total against Tally.
- Sales shows recorded sale amounts and counts recorded phones. A sold phone's purchase cost is its share of the supplier purchase invoice in Tally with the same IMEI, GST included, and profit / loss counts only those phones; the brand table says how many pieces have a cost. A phone gets a cost only if its IMEI is on the supplier purchase voucher in Tally (as a batch or serial number) and that voucher was synced. Each sale also shows its payment type and the finance, Cash, UPI and Pine Labs amounts for the whole bill (see below). Finance reads the Tally journals that settle customers' ledgers, by journal date: each lender's contribution and what the customer paid, with the journal, customer and bill. Sales whose bill names a lender are listed below it with their EMI down payments. Supplier item values and invoice totals are shown separately.
- If a supplier voucher reads differently from Tally without a new Tally revision, the app keeps the latest read, and **Activity** shows what changed. Open **Supplier vouchers to review** and use **Next** to see older entries.
- If the stock list is empty, the updated Windows connector also looks for inventory allocations under the voucher's ledgers. Leave the company open for older dates to be read again. For **No stock details received**, check whether the original voucher is accounting-only. Never add stock just to clear a review. For an incomplete stock line, check its item name, quantity and value against the invoice in Tally.

## Bringing in older sales

1. Open **Imports → Tally sync** and find the company.
2. Under **Read sales from**, choose an earlier date. Start with one month back. Select **Save sales date** and confirm.
3. Leave the billing PC on with Tally and the company open. It reads one older day every five minutes, so a full round takes about as long as the form says. Nothing needs installing on the PC.
4. Check a few older bills against Tally and look through **Bills to review** before going further back.

A later date stops reading older bills and keeps those already here. Customers brought in this way can be archived, not deleted.

## Bills without a buyer name

A bill with a valid mobile number and no buyer name is saved. If the number belongs to a customer, the bill goes on their record. Otherwise a new customer is added, shown as **Name not added**. Find them with **Customers → More filters → Name missing**. Open one and select **Add the name**. A corrected or later bill in Tally, or the VIP card sheet, also fills in a missing name; none of them changes a name that's there. No WhatsApp messages go to these customers until the name is added.

Once a number without a name has five bills, more bills on it are held, because it may be the shop's own number.

## Finance and cash on customer pages

- The connector also reads **Journal** vouchers. The shop clears a customer's ledger with one (Dr Cash, UPI Debtor, CARD PAYMENT DEBTOR or the lender; Cr the customer), so the customer page's **Finance and cash** card shows how much the lender financed and how much the customer paid. It needs the connector from this release; **Imports → Tally sync** shows payment journal contact, counts and journals to review.
- Journals link to a customer through the bill's Party A/c, in the same company. Bills made out to Cash or a lender, or to a ledger shared by several customers, show no split. Bills synced before this release get their Party A/c when the connector next re-reads their day (older days rotate one per pass).
- Verify with a known journal: open the customer of the bill it settles and compare the finance, cash and UPI amounts with the journal in Tally. A finance company's ledger that the card says isn't counted needs adding as another name of the lender under Settings → Lenders and brands.

## Payment on each sale

Sales data reads each bill's payment from Tally:

| The bill's Party A/c | What the sale shows |
| --- | --- |
| Cash, UPI, Pine Labs, a card or a bank account | The whole bill under that method |
| The customer's own ledger | The finance, Cash, UPI and Pine Labs amounts from the journals that settle it, whatever their date |
| A lender | Finance and the lender's name, without amounts, because the bill doesn't say how much was the down payment |

- The importer recognises collection accounts such as UPI Debtor and CARD PAYMENT DEBTOR. Other unrecognised debtor ledgers still need review. Only add a lender alias when the ledger belongs to that lender.
- **Over the bill by** — the journals settle a little more than the bill. Most finance sales do, because the lender's amount and the down payment together come to more than the price. Up to 5% is shown this way.
- **No payment journal found** — no Journal voucher for that customer has reached the app: it hasn't been entered in Tally, it was entered as another voucher type such as Receipt, it hasn't synced yet, or it was reversed. The connector reads today and yesterday every five minutes, and one older day per pass, starting from the supplier purchase date. A journal dated two or more days ago can therefore take about 22 hours of the billing PC being on to arrive.
- **Unclear in Tally** — the ledger is used by several customers, a journal settles two customers at once, the journals add up to over 5% more than the bill, or the customer has several bills and the payments don't add up to this one.
- **Cash, UPI or card** — the sale was typed in or imported from a file, or was synced before its Party A/c was kept, so only cash or finance is known.
- **Cash**, **UPI** and **Pine Labs** tabs list the bills paid that way, by sale date, with the total. They use the amounts above, so a bill whose payment isn't known is counted under **Bills not counted**, not in the total. The total is for sales made in those dates, not for money received in them: compare it with Tally bill by bill, not with a day's Cash ledger.
- To verify, open a known sale and compare its amounts with the journal in Tally. They add up to the bill, counting any card or bank payment, discount, unsettled part and amount over the bill named beside the type.

## Recovery

- No contact ever — confirm the same company is open, spelling matches, Windows can reach the dashboard and local Tally HTTP is on 9000. Reopen the connector and select **Sync now**. Never give the connector a dashboard password.
- Wrong company or start date before connecting — disconnect that key. If only the key was lost, use **Replace key** for the existing company. Replacing it invalidates the old key immediately and keeps prior bill links.
- Invalid or missing mobile, unknown finance company or invalid IMEI — fix the source bill or add the lender alias under Settings. The connector retries. Staff edits, changed item identities, existing purchases, EMI plans and bills a VIP reward was used on require manual reconciliation. A bill that only gave a VIP card can still be corrected in Tally.
- Many bills to review — they're grouped by reason and month under **Bills to review**. Choose a month to see its bills.
- "This mobile number is already on 5 bills without a name" — if it's a real customer, add their name in the app. If it's the shop's number, correct the bills in Tally.
- "Cancel VIP card … under Rewards" — the bill was cancelled in Tally but its card is still active. Cancel the card under Rewards; the connector then archives the bill on its next pass. If the card has already been used, reconcile by hand.
- Lost PC — **Disconnect** in the dashboard. On a retiring PC, also select **Remove all connections** to remove saved keys and Windows startup. To remove the app, exit the background process and delete `%LOCALAPPDATA%\MobileGharSync`.
- Windows blocks the unsigned app — use the shop’s IT approval process and verify the SHA-256 against the matching GitHub Actions Windows build. Keep Windows security protections enabled.

## Scope

The connector reads Tally sales, supplier purchase and journal vouchers via [Tally XML export](https://help.tallysolutions.com/sample-xml/) and [voucher filtering](https://help.tallysolutions.com/what-are-objects-and-collections-related-functions-in-tdl/). Supplier purchases are reported separately from customer sales. No Tally writes, customer messaging, new consent, automatic EMI schedules or payment sync. A finance sale without complete terms still needs its EMI plan in Mobile Ghar.

Today and yesterday are read first, then up to seven older days per pass. After catch-up, one earlier day rotates per pass to pick up backdated changes. A voucher from before yesterday that can't be read is passed over, with a warning in the server log; one from today or yesterday stops the pass and shows in the connector's status. Moving the supplier purchase date back, or the sales date to before it, adds its days to that rotation: eight months takes about 20 hours with the billing PC on and Tally open, and a backdated change to an older day can take as long to appear. Once the older purchases are in, moving the date forward again shortens the rotation and keeps the saved vouchers. Tally is the retry source. Keep the original company accessible. No invoice cache on the PC. Cancellation requires Tally to export a cancelled voucher with its original GUID. Deletion or absence never archives a purchase. Unsupported custom fields may require a mapping change.

For future releases use the GitHub Actions image. Its Windows runner builds the executable, checks Windows key encryption, and bundles the download into the Linux image. A standalone local Docker build needs the matching Windows artifact in `connector/download/` for the download button to work.
