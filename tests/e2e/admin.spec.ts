import { expect, test } from "@playwright/test";
import { shopWorkbook } from "../support/shop-sheet";
import { registerWorkbook } from "../support/tally";
import { ADMIN, newImei, newMobile, noHorizontalScroll, signIn, STAFF } from "./helpers";

test("staff can't open admin pages, even by typing the address", async ({ page }) => {
  await signIn(page, STAFF);
  await expect(page.getByRole("link", { name: "Settings" })).toHaveCount(0);
  for (const path of ["/settings", "/activity", "/imports", "/reports", "/reports/purchases/1", "/messages/offers/new"]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { name: "Admin only" })).toBeVisible();
  }
});

test("wrong password is refused", async ({ page }) => {
  await page.goto("/sign-in");
  await page.getByLabel("Username").fill("admin");
  await page.getByLabel("Password", { exact: true }).fill("not-the-password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("Username or password is incorrect.")).toBeVisible();
});

test("an offer shows recipients, exclusions and cost, and the cap blocks overspending", async ({ page }) => {
  await signIn(page, ADMIN);
  // Lower the cap so this selection goes over it.
  await page.goto("/settings");
  await page.getByLabel("Monthly spending cap for offers (₹)").fill("1");
  await page.getByRole("button", { name: "Save messaging settings" }).click();
  await expect(page.getByText("Saved.").first()).toBeVisible();

  await page.goto("/messages/offers/new");
  await page.getByRole("button", { name: "Count customers" }).click();
  await expect(page).toHaveURL(/#offer-audience$/);
  await expect(page.getByText(/can receive this offer/)).toBeVisible();
  await expect(page.getByText(/haven't agreed to offers/)).toBeVisible();
  await page.getByLabel("Approved template").selectOption("new_model_offer");
  await page.getByRole("button", { name: /Preview and review cost/ }).click();
  await expect(page).toHaveURL(/#offer-review$/);
  await page.getByLabel(/New model/).fill("Galaxy S26");
  await page.getByRole("textbox", { name: /^Offer/ }).fill("₹1,000 off");
  await page.getByLabel(/Header image link/).fill("https://example.com/offer.jpg");
  await page.getByRole("button", { name: /Update preview and cost/ }).click();
  await expect(page.getByText("Hi ", { exact: false }).first()).toBeVisible();
  await expect(page.getByText("This offer would go over the monthly cap")).toBeVisible();
  await expect(page.getByRole("button", { name: /Send offer/ })).toHaveCount(0);

  // The activity log shows the settings change.
  await page.goto("/activity?type=settings");
  await expect(page.getByText("Settings changed").first()).toBeVisible();
});

test("a TallyPrime sales register is recognised, mapped and checked in a dry run", async ({ page }) => {
  await signIn(page, ADMIN);
  const file = await registerWorkbook([
    { date: "2026-11-06", billNo: `E2E/T/${newMobile()}`, ledger: "Cash", buyer: "Register Buyer", address: `SILCHAR, MOB-${newMobile()}, CASH`, gross: 13000, items: [{ name: "Vivo Y19 (4/64GB)", value: 11016.95, imeis: [newImei()] }] },
    {
      date: "2026-11-06", billNo: `E2E/T/${newMobile()}`, ledger: "BAJAJ FINANCE LIMITED (DEBTOR)", buyer: "Register Buyer Two",
      address: `MEHERPUR, Mobile Number: ${newMobile()}, DOB.12/03/1990, BAJAJ FINANCE`, gross: 27499,
      items: [{ name: "SM-A176BXXX(A17 5G (6/128GB)", value: 23304.24, imeis: [newImei()] }],
    },
    { date: "2026-11-06", billNo: `E2E/T/${newMobile()}`, ledger: "(cancelled )" },
  ]);
  await page.goto("/imports");
  await page.getByLabel(/Excel \(\.xlsx\) or CSV file/).setInputFiles({ name: "register.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: file });
  await page.getByRole("button", { name: "Upload and map columns" }).click();
  await expect(page.getByText("Read as a TallyPrime sales register")).toBeVisible();
  await expect(page.getByLabel("Paid through (Tally ledger)")).toHaveValue("Paid through (Tally ledger)");
  await page.getByRole("button", { name: "Run dry run" }).click();
  await expect(page.getByText("Dry run finished. Check the report below, then import.")).toBeVisible();
  const views = page.getByRole("navigation", { name: "Views" });
  await views.getByRole("link", { name: /^Skipped/ }).click();
  await expect(page.getByText("Cancelled in Tally.")).toBeVisible();
  await views.getByRole("link", { name: /^New/ }).click();
  await expect(page.getByText(/No EMI details yet/)).toBeVisible();
  await page.getByRole("button", { name: "Cancel and delete file" }).click();
  await expect(page.getByText(/Nothing was imported\./)).toBeVisible();
});

test("a workbook's sheets can be switched, and each sheet's columns are matched afresh", async ({ page }) => {
  await signIn(page, ADMIN);
  const file = await shopWorkbook(
    [
      { "Bill Number": `E2E/S/${newMobile()}`, "Purchase Date": "2026-10-26", "Customer Name": "Sheet Buyer", "Mobile Number": Number(newMobile()), Brand: "Vivo", "Phone Model": "Y29", "Sale Type": "Cash", "Selling Price (₹)": 13999, "IMEI / Serial": Number(newImei()) },
      { "Bill Number": `E2E/S/${newMobile()}`, "Purchase Date": "2026-10-27", "Customer Name": "Sheet Buyer Two", "Mobile Number": Number(newMobile()), Brand: "Samsung", "Phone Model": "Galaxy A17", "Sale Type": "Finance", "Finance Company": "Bajaj Finance", "Selling Price (₹)": 24999, "IMEI / Serial": Number(newImei()) },
    ],
    [{ date: "2026-10-26", billNo: `E2E/T/${newMobile()}`, ledger: "Cash", buyer: "Register Buyer", address: `SILCHAR, MOB-${newMobile()}`, gross: 13000, items: [{ name: "Vivo Y19 (4/64GB)", value: 11016.95, imeis: [newImei()] }] }],
  );
  await page.goto("/imports");
  await page.getByLabel("The file contains").selectOption("emi_payments");
  await page.getByLabel(/Excel \(\.xlsx\) or CSV file/).setInputFiles({ name: "shop.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: file });
  await page.getByRole("button", { name: "Upload and map columns" }).click();
  // The sales sheet fits the EMI details import best, so it's read first.
  await expect(page.getByLabel("Sheet to import")).toHaveValue("ENTRY");
  await expect(page.getByLabel("EMI amount (₹)")).toHaveValue("Monthly EMI (₹)");
  await page.getByLabel("Sheet to import").selectOption("REWARDS");
  await page.getByRole("button", { name: "Read this sheet" }).click();
  await expect(page.getByText(/sheet “REWARDS”/)).toBeVisible();
  await expect(page.getByLabel("EMI amount (₹)")).toHaveValue("");
  await page.getByLabel("Sheet to import").selectOption("ENTRY");
  await page.getByRole("button", { name: "Read this sheet" }).click();
  await expect(page.getByText(/sheet “ENTRY”/)).toBeVisible();
  await expect(page.getByLabel("EMI amount (₹)")).toHaveValue("Monthly EMI (₹)");
  await page.getByRole("button", { name: "Run dry run" }).click();
  await expect(page.getByText("Dry run finished. Check the report below, then import.")).toBeVisible();
  await page.getByRole("navigation", { name: "Views" }).getByRole("link", { name: /^Skipped/ }).click();
  await expect(page.getByText("Cash sale, so it has no EMI plan.")).toBeVisible();
  await expect(page.getByText("No EMI details in this row yet.")).toBeVisible();
  await page.getByRole("button", { name: "Cancel and delete file" }).click();
  await expect(page.getByText(/Nothing was imported\./)).toBeVisible();
});

test("lenders and brands take other names for imports", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/settings/lists");
  const brand = page.getByRole("listitem").filter({ hasText: /^Nothing/ });
  await brand.getByText("Add other names").click();
  await brand.getByLabel("Other names for Nothing").fill("CMF, Nothing Phone");
  await brand.getByRole("button", { name: "Save other names" }).click();
  await expect(page.getByText("Also known as CMF").first()).toBeVisible();
  await expect(page.getByText("Also known as SM-, Galaxy")).toBeVisible();
});

test("admin pairs billing PC, sees contact, revokes key without a PC browser session", async ({ page, request }) => {
  await signIn(page, ADMIN);
  await page.goto("/imports");
  await page.getByRole("link", { name: "Tally sync" }).click();
  await page.getByLabel("Exact company name in Tally").fill("Test Billing Company");
  await page.getByRole("button", { name: "Create key" }).click();
  const token = await page.locator("code").filter({ hasText: /^[a-f0-9]{64}$/ }).innerText();
  const headers = { authorization: "Bearer " + token };
  const url = "/api/tally/sync";
  expect((await request.get(url)).status()).toBe(401);
  const config = await request.get(url, { headers });
  const { company, today } = await config.json();
  expect(company).toBe("Test Billing Company");
  const result = await request.post(url, { headers, data: { company: "Test Billing Company", sales: [] } });
  expect(result.status()).toBe(200);
  const purchase = await request.post(url, { headers, data: { company: "Test Billing Company", supplierPurchases: [{
    guid: "reports-e2e-supplier", revision: 1, date: today,
    voucherNo: "P/712", supplierReference: "SUP-E2E-712", supplier: "Test Stock Supplier",
    cancelled: false, gross: 23600,
    items: [{ name: "Vivo Y21", quantity: 2, rate: 10000, value: 20000, imeis: [] }],
  }] } });
  expect(await purchase.json()).toMatchObject({ saved: 1 });
  await page.reload();
  await expect(page.getByText(/Last contact/)).toBeVisible();
  await expect(page.getByText(token)).toHaveCount(0);
  await page.getByRole("link", { name: "Supplier purchases", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Business reports" })).toBeVisible();
  await expect(page.getByRole("table", { name: "Supplier purchases by brand" })).toBeVisible();
  await expect(page.getByRole("table", { name: "Sales by brand" })).toHaveCount(0);
  const vouchers = page.getByRole("table", { name: "Supplier purchase vouchers" });
  await expect(vouchers.getByText("Test Stock Supplier")).toBeVisible();
  await vouchers.getByRole("link", { name: "P/712" }).click();
  await expect(page.getByRole("table", { name: "Supplier voucher items" }).getByText("Vivo Y21")).toBeVisible();

  const bill = { revision: 1, date: today, cancelled: false, narration: "" };
  const sale = await request.post(url, { headers, data: { company, sales: [{
    ...bill, guid: "reports-e2e-sale", billNo: "E2E/PAID-1", buyer: "", ledger: "Split Payment Buyer", address: "Test Road",
    gross: 18500, items: [{ name: "Vivo Y21", quantity: 1, value: 15677.97, imeis: [newImei()] }],
    partyMobile: newMobile(), partyIsDebtor: true,
  }] } });
  expect(await sale.json()).toMatchObject({ saved: 1 });
  const journal = await request.post(url, { headers, data: { company, journals: [{ ...bill, guid: "reports-e2e-journal", voucherNo: "J/1", entries: [
    { ledger: "Cash", debit: true, amount: 1500 },
    { ledger: "UPI Debtor", debit: true, amount: 1000 },
    { ledger: "Pine Labs", debit: true, amount: 2000 },
    { ledger: "BAJAJ FINANCE LIMITED (DEBTOR)", debit: true, amount: 14000 },
    { ledger: "Split Payment Buyer", debit: false, amount: 18500 },
  ] }] } });
  expect(await journal.json()).toMatchObject({ saved: 1 });
  await page.goto("/reports?q=E2E/PAID-1");
  const row = page.getByRole("table", { name: "Sales transactions" }).getByRole("row").filter({ hasText: "E2E/PAID-1" });
  for (const text of ["Finance · Bajaj Finance", "₹14,000", "₹1,500", "₹1,000", "₹2,000"]) {
    await expect(row.getByRole("cell", { name: text, exact: true })).toBeVisible();
  }
  await noHorizontalScroll(page);
  await page.setViewportSize({ width: 360, height: 780 });
  await noHorizontalScroll(page);
  await page.setViewportSize({ width: 1280, height: 860 });
  for (const [tab, amount] of [["Cash", "₹1,500"], ["UPI", "₹1,000"], ["Pine Labs", "₹2,000"]] as const) {
    await page.getByRole("navigation", { name: "Report sections" }).getByRole("link", { name: tab, exact: true }).click();
    await expect(page.getByRole("heading", { name: tab, exact: true })).toBeVisible();
    const bill = page.getByRole("table", { name: tab + " payments" }).getByRole("row").filter({ hasText: "E2E/PAID-1" });
    await expect(bill.getByRole("cell", { name: amount, exact: true })).toBeVisible();
    await page.setViewportSize({ width: 360, height: 780 });
    await noHorizontalScroll(page);
    await page.setViewportSize({ width: 1280, height: 860 });
  }
  await page.getByRole("link", { name: "E2E/PAID-1" }).click();
  await expect(page.getByText("Finance · Bajaj Finance")).toBeVisible();

  await page.goto("/imports/tally");
  await page.getByLabel("Read supplier purchases from").fill("2025-01-15");
  await page.getByRole("button", { name: "Save start date" }).click();
  await expect(page.getByText(/Supplier purchases from 15 Jan 2025/)).toBeVisible();
  expect(await (await request.get(url, { headers })).json()).toMatchObject({ startDate: "2025-01-15" });

  // An earlier sales date brings in older bills, with or without a buyer name.
  const phone = newMobile();
  const older = (guid: string, date: string, address: string) => ({
    revision: 1, date, cancelled: false, narration: "", guid, billNo: "E2E/" + guid.toUpperCase(), buyer: "", ledger: "Cash", address,
    gross: 9000, items: [{ name: "Vivo Y21", quantity: 1, value: 7627.12, imeis: [newImei()] }],
  });
  const sendOlder = async () => (await request.post(url, { headers, data: { company, sales: [
    older("old-1", "2025-02-10", "Camp Road, MOB-" + phone), older("old-2", "2025-02-11", "Camp Road"), older("old-3", "2025-03-12", "Camp Road"),
  ] } })).json();
  expect(await sendOlder()).toMatchObject({ saved: 0, review: 0, unchanged: 3 });
  page.once("dialog", (dialog) => dialog.dismiss());
  await page.getByLabel("Read sales from").fill("2025-02-01");
  await page.getByRole("button", { name: "Save sales date" }).click();
  await expect(page.getByText(/Sales from 1 Feb 2025/)).toHaveCount(0);
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Save sales date" }).click();
  await expect(page.getByText(/Sales from 1 Feb 2025/)).toBeVisible();
  expect(await sendOlder()).toMatchObject({ saved: 1, review: 2 });

  await page.reload();
  await expect(page.getByText("2 need review")).toBeVisible();
  await page.getByText("Bills to review", { exact: true }).click();
  await expect(page.getByText("Check buyer mobile in Tally.")).toBeVisible();
  await page.getByRole("link", { name: "Feb 2025 (1)" }).click();
  await expect(page.getByText("E2E/OLD-2")).toBeVisible();
  await expect(page.getByText("E2E/OLD-3")).toHaveCount(0);
  await page.setViewportSize({ width: 360, height: 780 });
  await noHorizontalScroll(page);

  await page.goto("/customers");
  await page.getByText("More filters").click();
  await page.getByLabel("Name missing").check();
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect(page.getByText("1 customer found")).toBeVisible();
  await noHorizontalScroll(page);
  await page.getByRole("link", { name: /Name not added/ }).click();
  await expect(page.getByRole("heading", { name: "Name not added" })).toBeVisible();
  await noHorizontalScroll(page);
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.getByRole("link", { name: "Add the name" }).click();
  await page.getByLabel("Name", { exact: true }).fill("Test Added Later");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("heading", { name: "Test Added Later" })).toBeVisible();

  // A review older than the first page stays reachable, even when dates tie.
  for (const offset of [0, 25, 50]) {
    const supplierPurchases = Array.from({ length: offset === 50 ? 1 : 25 }, (_, i) => ({
      guid: "review-e2e-" + (offset + i), voucherNo: "Held/" + (offset + i),
      supplier: "Test Stock Supplier", supplierReference: "", revision: 1, date: today,
      cancelled: false, gross: 100, items: [{ name: "", quantity: null, rate: null, value: null, imeis: [] }],
    }));
    const result = await request.post(url, { headers, data: { company, supplierPurchases } });
    expect(await result.json()).toMatchObject({ review: supplierPurchases.length });
  }
  await page.goto("/imports/tally");
  await page.getByText("Supplier vouchers to review", { exact: true }).click();
  await expect(page.getByText(/No stock details received/)).toHaveCount(50);
  await page.getByRole("link", { name: "Next", exact: true }).click();
  await page.getByRole("link", { name: "Held/0", exact: true }).click();
  await expect(page.getByText(/No stock details received/)).toBeVisible();

  await page.goto("/imports/tally");
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Disconnect", exact: true }).click();
  await expect(page.getByText(/Disconnected/)).toBeVisible();
  expect((await request.get(url, { headers })).status()).toBe(401);
});
