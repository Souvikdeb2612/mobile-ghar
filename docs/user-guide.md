# Mobile Ghar dashboard: user guide

For the proprietor and shop staff. Works on a phone or a laptop.

## Signing in

Open the shop's dashboard address and sign in with your own username and password. If you forget your password, ask the admin to reset it. After too many wrong passwords the app makes you wait 15 minutes.

Sign out from the menu (on a phone: **More** at the bottom).

## Finding a customer

Use the search box at the top of every page. You can type:

- a **mobile number** (`90000 12345`, with or without +91): opens the customer straight away;
- an **IMEI** (15 digits): opens the customer who bought that phone;
- a **bill number** (just the number at the end is enough: `1234` finds `MG/SIL/1234`) or a **voucher / VIP card number**;
- part of a **name** (`rahul`).

## A new customer or a new sale

1. Tap **New customer or sale** and type the customer's mobile number.
2. If they have bought from us before, the app says so. Tap **Add purchase for …** so all their phones stay on one record.
3. For a new customer, fill in their name and details, then the purchase: bill number, date and amount from the Tally bill, the brand, model and IMEI.
   - Dial `*#06#` on the phone, or read the box, for the IMEI. The app checks it; a typo is caught at once.
   - Untick **This is a phone** for accessories (no IMEI needed).
4. For a finance sale choose **Finance (EMI)** and fill in the finance company, EMI amount, number of EMIs and first EMI date.
   - For a customer who bought earlier and is already paying EMIs, also fill in **Amount paid so far**, so the app knows which EMI is next. Otherwise the plan shows as *Overdue*.
   - If the customer paid some EMIs in advance at the counter, type how many in **EMIs paid in advance**. The number of EMIs is all of them, including those. The first EMI date is the first one due after them. No reminders go out for EMIs paid in advance.
5. For every finance sale, ask whether they want EMI reminders on WhatsApp. If they say yes, tick **Customer agreed to get EMI reminders on WhatsApp** and choose how they agreed. Reminders only go to customers who agreed.
6. Tick **Customer agreed to receive offers on WhatsApp** only if they said yes, and choose how they agreed.

## Customers without a name

If a bill in Tally has a mobile number but no buyer name, the customer shows as **Name not added**. To see them all, open **Customers**, tap **More filters**, tick **Name missing** and tap **Apply filters**. Open one, tap **Add the name**, type it and save. If you add the name to the bill in Tally, it fills in here by itself. These customers get no WhatsApp messages until the name is added.

## EMIs

The **EMIs** page shows what is due this week, what is overdue, and all active plans.

**Needs consent** lists customers with an active EMI plan who haven't agreed to reminders, so none are sent. Ask them when they visit or call, then open the customer, tap *Edit* and tick **Customer agreed to get EMI reminders on WhatsApp**.

**Needs details** lists finance sales with no EMI details yet, such as sales brought in from Tally. Reminders can't go out for them. Tap one, fill in the EMI amount, number of EMIs and first EMI date from the finance company's papers, and save.

- **Update paid amount**: on the customer page, open *Update paid amount* and type the total paid so far, including any EMIs paid in advance, or tap *Record one EMI paid*. The next due date and balance update. When everything is paid, the plan closes by itself.
- The finance company doesn't tell us about payments, so the paid amount is only as current as the last update. The app shows when it was last updated and by whom.
- **Finance and cash**: for bills that come from Tally in the customer's own name, the customer page shows how much the finance company paid and how much the customer paid in cash, UPI or card, from the journal entered in Tally. If it says a bill is recorded as cash but Tally shows finance, tap *Edit the purchase*, choose **Finance (EMI)** and fill in the EMI details.
- **Send reminder** sends a WhatsApp reminder now. Reminders also go out automatically a few days before each due date. Both only go to customers who agreed to reminders.

Badges: **Active** · **Due today** · **Overdue** (the next EMI date has passed without a recorded payment) · **Closed**.

## VIP cards

- **Issue**: on the customer page, tap **Issue VIP card** on the purchase. Type the number printed on the card and give the card to the customer. Any bill can get a card, one per bill. Cards are valid for 6 months.
- **Redeem**, when the customer buys their next phone:
  1. Tap **Redeem voucher** and type the card number.
  2. Type the new phone's price before the reward and tap **Work out reward**. The app shows how much to take off.
  3. Make the bill in Tally with the reward taken off. It shows up here a few minutes later. If this shop's Tally isn't connected, add the purchase in the app.
  4. Choose the bill and tap **Redeem**. This marks the card as used.
- A card works once, on a phone, never on the bill it came with, and not after it expires. Older vouchers that already show an amount keep it, and skip step 2.
- If a bill is cancelled in Tally, ask the admin to cancel its card under **Rewards**. The bill waits under **Bills to review** until then.
- **Rewards** lists active vouchers, those expiring in the next 30 days, used, expired and cancelled ones.

## WhatsApp messages

- EMI reminders go out by themselves. Customers who reply **STOP** get no more messages of any kind; the app records this immediately.
- If a customer asks at the counter to stop messages, tick *Customer asked to stop all WhatsApp messages* on their record. Only the admin can undo this.
- **Messages** shows every message and whether it was sent, delivered, read, failed or not sent (and why).
- The app never shows WhatsApp chats. Reply to customers in the WhatsApp Business app as usual.

## For the admin

- **Offers**: Messages → New offer. Choose customers (brand, model, finance company, when they bought, active EMI, language), pick an approved template, check the preview and the cost, then send. Only customers who agreed to offers receive them. The monthly spending cap blocks offers that would cost too much.
- **Imports**: upload an Excel or CSV export from Tally or your sheets, match the columns, run the dry run, read the report, then import. Importing the same file again updates records instead of duplicating them. Nothing is written back to Tally.
  - **Workbooks with several sheets**: the app reads the sheet that suits the import and names it at the top. To use another sheet, choose it under **Sheet to import** and tap **Read this sheet**, before the dry run.
  - **From Tally**: export the sales register (TAX INVOICE Register) with item details and IMEIs, the same way as the sample you sent, one month per file. Upload it as it is. The app reads the mobile number and date of birth from the buyer's address, the brand from the item name, and cash or finance from the ledger. The report lists each problem with its row and bill number; correct those bills in Tally and import the file again.
  - **EMI details**: choose *EMI details and paid amounts* for a sheet with the IMEI, bill number, loan number or mobile, plus the EMI amount, number of EMIs and first EMI date (a finance company's report, or a sheet typed at the shop). It adds the details to sales already in the app. A sheet with only the amount paid so far updates that.
  - **The shop's sales sheet** (the ENTRY sheet of your template): use it once, to bring in your existing records when you start using the app. Upload the whole workbook as *EMI details and paid amounts*, after the Tally registers for the same months. Cash sales, and finance sales whose EMI details aren't filled in yet, are skipped; upload the sheet again once you've filled them in. Write the finance company's name for every finance sale: "Other Finance" can't be imported, because reminders name the company. A Yes in **EMI Reminder Consent** or **Offers Consent** records that consent for the customer with that mobile number, even on a row that is skipped. A No changes nothing, and nor does a Yes for a customer who withdrew consent in the app: the report says so. To change consent, use the customer's page.
    - The app doesn't read **EMI Paid Through Date**. Customers who were already paying EMIs show as *Overdue*, and get no reminders, until you record what they've paid: open each one from EMIs → Overdue and use *Update paid amount*.
    - After that you don't need to keep the sheet. Record new sales, EMI details, payments and consent in the app.
  - **Your VIP card sheet**: use it once, to bring in the cards you've already given out. Upload the whole workbook as *VIP cards already given out*. Each card needs its bill to be in the app first. Cards still in the box are left out. Read the report before you import: it lists each card it couldn't match and why, such as a missing bill number. Correct those in the sheet and upload it again; cards already imported are skipped. If a customer has no name in the app yet, the sheet's name is added. A card marked as redeemed also needs the bill it was used on and that phone's price. After that, issue and redeem cards in the app.
- **Older bills from Tally**: Imports → Tally sync → **Read sales from**. Choose an earlier date to bring in older bills. Go back one month first and check it. Keep the billing PC on with Tally open; it takes most of a day or more. These customers can be archived later, but not deleted.
- **Bills to review** (same page): bills the app couldn't save, by reason and month. Correct them in Tally and they come in by themselves.
- **Activity**: every change (who, what, when, before and after), every voucher and every message. It can't be edited or deleted.
- **Settings**: reminder timing, message prices and the monthly cap, opt-out words, reward slabs and voucher validity, templates, finance companies and brands, and users.
  - **Other names** (Settings → Lenders and brands): if an import says a finance company or brand isn't recognised, add the name it shows as another name of the right entry, for example `TVS FINANCE` for TVS Credit, then run the dry run again.
- **Users**: add staff, reset passwords, and deactivate people who leave. Deactivating signs them out at once.
- **Archive** (customer or purchase page): hides a record without deleting it. Restore it the same way.

## When something goes wrong

- A red message under a field explains what to fix; what you typed is kept.
- If a page won't load, check the internet connection and tap *Try again*.
- If something keeps going wrong, note what you were doing and the time, and call Aestheria Studio.
