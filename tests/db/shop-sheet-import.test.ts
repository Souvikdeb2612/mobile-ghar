/**
 * The shop's own sales sheet (SPEC §3.8): a workbook with several sheets, a
 * sale per row, cash sales and finance sales without EMI details mixed in,
 * catch-all choices ("Others", "Other Finance") and EMIs paid in advance
 * (SPEC §3.3). Synthetic data only.
 */
import ExcelJS from "exceljs";
import { asc, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditLog, brands, customers, emiPlans, importJobs, inboundEvents, purchases } from "@/server/db/schema";
import { autoMap } from "@/server/imports/fields";
import { parseImportFile } from "@/server/imports/parse";
import { changeImportSheet, confirmImport, createImportJob, executeImportJob, getImportJob, runDryRun } from "@/server/imports/run";
import { createCustomer } from "@/server/services/customers";
import { updatePaidAmount } from "@/server/services/emis";
import { customerInput, freshDatabase, type TestContext } from "../support/db";
import { SALES_HEADER, shopWorkbook, type SalesRow } from "../support/shop-sheet";
import { fakeImei, type TallyBill } from "../support/tally";

let t: TestContext;
beforeAll(async () => {
  t = await freshDatabase();
});
afterAll(() => t.close());

const imei = Array.from({ length: 8 }, () => fakeImei());
const sale = (n: number, values: SalesRow): SalesRow => ({
  "Bill Number": `S/${n}`,
  "VIP Customer ID": `TV-000${n}`,
  "Customer Name": `Test Sheet ${n}`,
  "Mobile Number": 9000080000 + n,
  Colour: "Blue",
  "Cost Price (₹)": 1000,
  "EMI Reminder Consent": "Yes",
  "Offers Consent": "No",
  ...values,
});
const finance = (lender: string): SalesRow => ({ "Sale Type": "Finance", "Finance Company": lender });
const emi = (amount: number, tenure: number, advance?: number): SalesRow => ({
  "Monthly EMI (₹)": amount,
  "EMI Tenure (Months)": tenure,
  "First EMI Due Date": "2026-12-02",
  ...(advance ? { "Advance EMI Count (Manual)": advance, "Advance EMI Amount (₹) (Manual)": advance * amount } : {}),
});

/** Sheet rows 7 to 14. */
function sales(filledLater = false): SalesRow[] {
  return [
    sale(1, { "Purchase Date": "2026-10-26", Brand: "Samsung", "Phone Model": "Galaxy A17 5G", "Storage / Variant": "6/128GB", ...finance("Bajaj Finance"), "Selling Price (₹)": 24999, "Down Payment (₹)": 2000, "IMEI / Serial": Number(imei[0]), ...emi(2375, 10, 2) }),
    sale(2, { "Purchase Date": "2026-10-26", "EMI Reminder Consent": "No", Brand: "Vivo", "Phone Model": "Y29", ...finance("HDB Financial Services"), "Selling Price (₹)": 18999, "Down Payment (₹)": 1297, "IMEI / Serial": Number(imei[1]), ...emi(3283, 6, filledLater ? 1 : undefined) }),
    sale(3, { "Purchase Date": "2026-10-27", "Offers Consent": "Yes", Brand: "Samsung", "Phone Model": "Galaxy M15", "Sale Type": "Cash", "Selling Price (₹)": 13999, "IMEI / Serial": Number(imei[2]) }),
    sale(4, { "Purchase Date": "2026-10-27", Brand: "Vivo", "Phone Model": "T4", ...finance("Bajaj Finance"), "Selling Price (₹)": 21999, "Down Payment (₹)": 3000, "IMEI / Serial": Number(imei[3]), ...(filledLater ? emi(1500, 6, 1) : {}) }),
    sale(5, { "Purchase Date": "2026-10-28", Brand: "Samsung", "Phone Model": "Galaxy A07", ...finance("Other Finance"), "Selling Price (₹)": 9999, "Down Payment (₹)": 1000, "IMEI / Serial": Number(imei[4]), ...emi(1500, 6) }),
    sale(6, { "Purchase Date": "2026-10-28", Brand: "OTHERS", "Phone Model": "Feature Phone F1", "Sale Type": "Cash", "Selling Price (₹)": 1499 }),
    sale(7, { "Purchase Date": "2026-10-29", Brand: "Others", "Phone Model": "Vivo Y19", "Sale Type": "Cash", "Selling Price (₹)": 11999, "IMEI / Serial": Number(imei[5]) }),
    // A sheet may fill 0 in the advance EMI column before the EMI details are known.
    sale(8, { "Purchase Date": "2026-10-29", Brand: "Samsung", "Phone Model": "Galaxy A35", ...finance("Bajaj Finance"), "Selling Price (₹)": 30999, "Down Payment (₹)": 5000, "IMEI / Serial": Number(imei[6]), "Advance EMI Count (Manual)": 0 }),
  ];
}
const register: TallyBill[] = [
  { date: "2026-10-26", billNo: "T/SIL/1", ledger: "Cash", buyer: "Tally Buyer", address: "SILCHAR, MOB-9000080101", gross: 13000, items: [{ name: "Vivo Y19 (4/64GB)", value: 11016.95, imeis: [imei[7]!] }] },
];

async function importNow(id: number) {
  await confirmImport(t.db, t.admin, id);
  await executeImportJob(t.db, id);
  const [job] = await t.db.select().from(importJobs).where(eq(importJobs.id, id));
  return job!;
}
const mobileOf = (n: number) => `+91${9000080000 + n}`;
const customerOf = async (n: number) => (await t.db.select().from(customers).where(eq(customers.mobile, mobileOf(n))))[0]!;
const purchaseByBill = async (billNo: string) => (await t.db.select().from(purchases).where(eq(purchases.billNo, billNo)).orderBy(asc(purchases.id)))[0]!;
const planFor = async (billNo: string) => (await t.db.select().from(emiPlans).where(eq(emiPlans.purchaseId, (await purchaseByBill(billNo)).id)))[0];

describe("a workbook with several sheets", () => {
  it("reads the sheet that fits the import, or the one asked for", async () => {
    const book = await shopWorkbook(sales(), register);
    const forEmis = await parseImportFile("shop.xlsx", book, "emi_payments");
    expect(forEmis).toMatchObject({ sheetName: "ENTRY", sheetNames: ["TAX INVOICE Register", "ENTRY", "REWARDS"], headers: [...SALES_HEADER] });
    expect(forEmis.meta[0]!.row).toBe(7);
    const forCustomers = await parseImportFile("shop.xlsx", book, "customers");
    expect(forCustomers).toMatchObject({ sheetName: "TAX INVOICE Register", format: "tally-sales-register" });
    expect((await parseImportFile("shop.xlsx", book, "customers", { name: "REWARDS" })).headers[0]).toBe("VIP Card ID");
    await expect(parseImportFile("shop.xlsx", book, "customers", { name: "Sheet9" })).rejects.toThrow(/no sheet called "Sheet9"/);
    // An import uploaded before sheets could be chosen has no sheet stored, and keeps reading the first.
    expect((await parseImportFile("shop.xlsx", book, "emi_payments", { name: null })).sheetName).toBe("TAX INVOICE Register");
  });

  it("passes over a sheet that can't be read, or has no data, instead of refusing the upload", async () => {
    const wb = new ExcelJS.Workbook();
    // A register without its Gross Total and Value columns can't be read.
    const broken = wb.addWorksheet("TAX INVOICE Register");
    [["TEST SHOP"], ["TAX INVOICE Register"], ["Date", "Particulars", "Voucher No."], [new Date(Date.UTC(2026, 9, 26)), "Cash", "T/1"]].forEach((r) => broken.addRow(r));
    wb.addWorksheet("Template").addRow(["Bill Number", "Customer Name", "Mobile Number", "IMEI / Serial", "Selling Price (₹)", "Sale Type"]);
    const sales = wb.addWorksheet("Sales");
    sales.addRow(["Bill Number", "Customer Name", "Mobile Number", "Selling Price (₹)"]);
    sales.addRow(["S/99", "Test Sheet Nine", 9000080099, 9999]);
    const book = Buffer.from(await wb.xlsx.writeBuffer());
    expect((await parseImportFile("book.xlsx", book, "customers")).sheetName).toBe("Sales");
    await expect(parseImportFile("book.xlsx", book, "customers", { name: "TAX INVOICE Register" })).rejects.toThrow(/no Gross Total or Value column/);
  });
});

describe("importing the shop's sales sheet (SPEC §3.8)", () => {
  it("switches to the sales sheet, which clears the column choices", async () => {
    const id = await createImportJob(t.db, t.admin, { kind: "customers", fileName: "shop.xlsx", data: await shopWorkbook(sales(), register) });
    expect((await getImportJob(t.db, id))!.sheetName).toBe("TAX INVOICE Register");
    await runDryRun(t.db, t.admin, id, autoMap("customers", (await getImportJob(t.db, id))!.headers, {}));
    expect((await getImportJob(t.db, id))!.status).toBe("checked");
    await changeImportSheet(t.db, t.admin, id, "ENTRY");
    const job = (await getImportJob(t.db, id))!;
    expect(job).toMatchObject({ sheetName: "ENTRY", headers: [...SALES_HEADER], rowCount: 8, status: "uploaded", mapping: null, counts: null, report: null });
    await t.db.update(importJobs).set({ status: "cancelled", fileData: null }).where(eq(importJobs.id, id));
  });

  it("imports sales and EMI plans, with EMIs paid in advance counted as paid", async () => {
    const id = await createImportJob(t.db, t.admin, { kind: "customers", fileName: "shop.xlsx", data: await shopWorkbook(sales(), register) });
    await changeImportSheet(t.db, t.admin, id, "ENTRY");
    const mapping = autoMap("customers", (await getImportJob(t.db, id))!.headers, {});
    expect(Object.values(mapping)).not.toContain("VIP Customer ID");
    await runDryRun(t.db, t.admin, id, mapping);
    const checked = (await getImportJob(t.db, id))!;
    expect(checked.counts).toEqual({ new: 7, updated: 0, skipped: 0, failed: 1 });
    const failed = checked.report!.rows.filter((r) => r.outcome === "failed");
    expect(failed.map((r) => [r.row, r.ref])).toEqual([[11, "S/5"]]);
    expect(failed[0]!.reasons.join(" ")).toMatch(/"Other Finance" doesn't say which company/);

    const job = await importNow(id);
    expect(job.counts).toEqual({ new: 7, updated: 0, skipped: 0, failed: 1 });
    expect(await planFor("S/1")).toMatchObject({
      emiAmountPaise: 2_375_00,
      tenureMonths: 10,
      advanceEmis: 2,
      paidAmountPaise: 2_375_00 * 2,
      firstDueDate: "2026-12-02",
      nextDueDate: "2026-12-02",
      downPaymentPaise: 2_000_00,
      status: "active",
    });
    expect(await planFor("S/2")).toMatchObject({ tenureMonths: 6, advanceEmis: 0, paidAmountPaise: 0, nextDueDate: "2026-12-02" });
    expect(await planFor("S/4")).toBeUndefined();
    expect(await planFor("S/8")).toBeUndefined();

    // "Others" names no brand: one is looked for in the model name, or the brand is left empty.
    const [vivo] = await t.db.select().from(brands).where(eq(brands.name, "Vivo"));
    expect((await purchaseByBill("S/7")).brandId).toBe(vivo!.id);
    expect((await purchaseByBill("S/6")).brandId).toBeNull();
    const row6 = job.report!.rows.find((r) => r.ref === "S/6")!;
    expect(row6.reasons.join(" ")).toMatch(/"OTHERS" doesn't name a brand/);

    // A Yes in a consent column records it; a No records nothing.
    expect(await customerOf(1)).toMatchObject({ remindersOptIn: true, remindersOptInSource: "Imported from a sheet", offersOptIn: false });
    expect(await customerOf(2)).toMatchObject({ remindersOptIn: false, remindersOptInSource: null });
    expect(await customerOf(3)).toMatchObject({ offersOptIn: true, offersOptInSource: "Imported from a sheet" });
  });

  it("adds EMI details from the same sheet later, skipping cash sales and rows not filled in yet", async () => {
    const id = await createImportJob(t.db, t.admin, { kind: "emi_payments", fileName: "shop-later.xlsx", data: await shopWorkbook(sales(true), register) });
    const job = (await getImportJob(t.db, id))!;
    expect(job.sheetName).toBe("ENTRY");
    await runDryRun(t.db, t.admin, id, autoMap("emi_payments", job.headers, {}));
    const done = await importNow(id);
    expect(done.counts).toEqual({ new: 1, updated: 1, skipped: 5, failed: 1 });
    const reasons = Object.fromEntries(done.report!.rows.map((r) => [r.ref, r.reasons.join(" ")]));
    expect(reasons["S/1"]).toBe("Already up to date.");
    expect(reasons["S/3"]).toBe("Cash sale, so it has no EMI plan.");
    expect(reasons["S/6"]).toBe("Cash sale, so it has no EMI plan.");
    expect(reasons["S/8"]).toBe("No EMI details in this row yet.");
    expect(reasons["S/5"]).toMatch(/No purchase in the app matches/);

    // An advance EMI added to an existing plan counts as paid; the due dates stay the same.
    expect(await planFor("S/2")).toMatchObject({ tenureMonths: 6, advanceEmis: 1, paidAmountPaise: 3_283_00, nextDueDate: "2026-12-02" });
    expect(await planFor("S/4")).toMatchObject({ tenureMonths: 6, advanceEmis: 1, paidAmountPaise: 1_500_00, nextDueDate: "2026-12-02", lenderId: t.lenderId });
  });

  it("keeps an EMI recorded as paid when advance EMIs are added later", async () => {
    const plan = (await planFor("S/2"))!;
    await updatePaidAmount(t.db, t.staff, plan.id, 3_283_00 * 2); // December's EMI, after the advance one
    expect(await planFor("S/2")).toMatchObject({ advanceEmis: 1, nextDueDate: "2027-01-02" });
    const rows = sales(true).map((r) => (r["Bill Number"] === "S/2" ? { ...r, "Advance EMI Count (Manual)": 2 } : r));
    const id = await createImportJob(t.db, t.admin, { kind: "emi_payments", fileName: "shop-advance.xlsx", data: await shopWorkbook(rows, register) });
    await runDryRun(t.db, t.admin, id, autoMap("emi_payments", (await getImportJob(t.db, id))!.headers, {}));
    expect((await importNow(id)).counts).toMatchObject({ updated: 1, failed: 1 });
    expect(await planFor("S/2")).toMatchObject({ advanceEmis: 2, paidAmountPaise: 3_283_00 * 3, nextDueDate: "2027-01-02" });
  });

  it("refuses a paid amount that leaves out the EMIs paid in advance", async () => {
    const plan = (await planFor("S/1"))!;
    await expect(updatePaidAmount(t.db, t.staff, plan.id, 2_375_00)).rejects.toThrow(/2 EMIs paid in advance/);
    await updatePaidAmount(t.db, t.staff, plan.id, 2_375_00 * 3);
    expect(await planFor("S/1")).toMatchObject({ paidAmountPaise: 2_375_00 * 3, nextDueDate: "2027-01-02" });
  });
});

describe("consent in the shop's sales sheet (SPEC §3.8, §9 Q24)", () => {
  const noConsent = { remindersOptIn: false, remindersOptInAt: null, remindersOptInSource: null };
  const recordedReminders = "Recorded the customer's consent to EMI reminders.";

  it("records a Yes from the EMI details import, even on rows it skips, and never adds back consent withdrawn in the app", async () => {
    await createCustomer(t.db, t.staff, customerInput({ mobile: mobileOf(21), remindersOptIn: false, remindersOptInSource: null }));
    await createCustomer(t.db, t.staff, customerInput({ mobile: mobileOf(22) })); // already agreed to reminders
    await createCustomer(t.db, t.staff, customerInput({ mobile: mobileOf(23), remindersOptIn: false, remindersOptInSource: null }));
    const archivedId = await createCustomer(t.db, t.staff, customerInput({ mobile: mobileOf(25), remindersOptIn: false, remindersOptInSource: null }));
    await t.db.update(customers).set({ archivedAt: new Date() }).where(eq(customers.id, archivedId));
    // From the imports above: S/1's and S/3's customers were never asked; S/4's withdrew on their page on 10 November.
    await t.db.update(customers).set(noConsent).where(inArray(customers.mobile, [mobileOf(1), mobileOf(3)]));
    await t.db.update(customers).set({ ...noConsent, remindersWithdrawnAt: new Date("2026-11-10T06:00:00Z") }).where(eq(customers.mobile, mobileOf(4)));

    const later = sales(true);
    const rows = [
      later[0]!, // S/1, whose plan is up to date
      later[3]!, // S/4
      { ...later[2]!, "Mobile Number": 9000089999 }, // S/3, a cash sale typed with a mobile that isn't a customer's: found by its IMEI
      sale(21, { "Purchase Date": "2026-10-30", "Sale Type": "Cash", "Selling Price (₹)": 13999, "Offers Consent": "Yes" }),
      sale(22, { "Purchase Date": "2026-10-30", ...finance("Bajaj Finance"), "Selling Price (₹)": 20999, "EMI Reminder Consent": "No" }),
      sale(23, { "Purchase Date": "2026-10-30", "Sale Type": "Cash", "Selling Price (₹)": 999, "EMI Reminder Consent": "Maybe" }),
      sale(24, { "Purchase Date": "2026-10-30", "Sale Type": "Cash", "Selling Price (₹)": 999 }),
      sale(25, { "Purchase Date": "2026-10-30", "Sale Type": "Cash", "Selling Price (₹)": 999 }),
    ];
    const id = await createImportJob(t.db, t.admin, { kind: "emi_payments", fileName: "shop-consent.xlsx", data: await shopWorkbook(rows, register) });
    await runDryRun(t.db, t.admin, id, autoMap("emi_payments", (await getImportJob(t.db, id))!.headers, {}));
    expect((await getImportJob(t.db, id))!.counts).toEqual({ new: 0, updated: 3, skipped: 5, failed: 0 });
    expect((await customerOf(21)).remindersOptIn).toBe(false); // the dry run writes nothing

    const done = await importNow(id);
    expect(done.counts).toEqual({ new: 0, updated: 3, skipped: 5, failed: 0 });
    const reasons = Object.fromEntries(done.report!.rows.map((r) => [r.ref, r.reasons]));
    expect(reasons["S/1"]).toEqual([recordedReminders]);
    expect(reasons["S/4"]).toEqual([
      "Already up to date.",
      "The customer withdrew consent to EMI reminders on 10 Nov 2026, so the sheet's Yes wasn't recorded. If they agree again, tick it on their page.",
    ]);
    expect(reasons["S/3"]).toEqual(["Cash sale, so it has no EMI plan.", recordedReminders]);
    expect(reasons["S/21"]).toEqual(["Cash sale, so it has no EMI plan.", "Recorded the customer's consent to EMI reminders and offers."]);
    expect(reasons["S/22"]).toEqual(["No EMI details in this row yet."]);
    expect(reasons["S/23"]).toEqual(["Cash sale, so it has no EMI plan.", 'EMI reminder consent "Maybe" isn\'t Yes or No, so it was left as it was.']);
    expect(reasons["S/24"]).toEqual(["Cash sale, so it has no EMI plan.", "The consent wasn't recorded, because the row's mobile number doesn't match a customer."]);
    expect(reasons["S/25"]).toEqual(["Cash sale, so it has no EMI plan.", "The consent wasn't recorded, because the customer's record is archived."]);

    const c21 = await customerOf(21);
    expect(c21).toMatchObject({ remindersOptIn: true, offersOptIn: true, remindersOptInSource: "Imported from a sheet", offersOptInSource: "Imported from a sheet" });
    expect(c21.remindersOptInAt).toBeInstanceOf(Date);
    expect(await customerOf(1)).toMatchObject({ remindersOptIn: true, remindersOptInSource: "Imported from a sheet" });
    expect(await customerOf(3)).toMatchObject({ remindersOptIn: true });
    expect(await customerOf(4)).toMatchObject({ remindersOptIn: false }); // withdrawn stays withdrawn
    expect(await customerOf(22)).toMatchObject({ remindersOptIn: true, remindersOptInSource: "Signed at counter" });
    expect(await customerOf(23)).toMatchObject({ remindersOptIn: false });
    expect(await customerOf(25)).toMatchObject({ remindersOptIn: false });
    const logs = await t.db.select().from(auditLog).where(eq(auditLog.customerId, c21.id));
    expect(logs.find((l) => l.action === "customer.updated")!.after).toMatchObject({ remindersOptIn: true, offersOptIn: true, importId: id });
  });

  it("keeps a WhatsApp YES the number sent before it was a customer, when the number is on two rows", async () => {
    await t.db.insert(inboundEvents).values({ wamid: "wamid.consent.yes", fromMobile: mobileOf(30), receivedAt: new Date("2026-11-01T05:00:00Z"), isOptIn: true, keyword: "YES" });
    const rows = [
      sale(30, { "Purchase Date": "2026-10-30", Brand: "Samsung", "Phone Model": "Charger", "Sale Type": "Cash", "Selling Price (₹)": 999 }),
      sale(31, {
        "Purchase Date": "2026-10-31",
        "Customer Name": "Test Sheet 30",
        "Mobile Number": 9000080030,
        Brand: "Samsung",
        "Phone Model": "Cable",
        "Sale Type": "Cash",
        "Selling Price (₹)": 499,
        "Offers Consent": "Yes",
      }),
    ];
    const id = await createImportJob(t.db, t.admin, { kind: "customers", fileName: "shop-yes.xlsx", data: await shopWorkbook(rows, register) });
    await changeImportSheet(t.db, t.admin, id, "ENTRY");
    await runDryRun(t.db, t.admin, id, autoMap("customers", (await getImportJob(t.db, id))!.headers, {}));
    const done = await importNow(id);
    expect(done.counts).toMatchObject({ new: 2, failed: 0 });
    const c = await customerOf(30);
    expect(c).toMatchObject({ offersOptIn: true, offersOptInSource: 'Replied "YES" on WhatsApp', remindersOptIn: true });
    const logs = await t.db.select().from(auditLog).where(eq(auditLog.customerId, c.id));
    expect(logs.map((l) => l.action)).not.toContain("customer.updated");
  });
});
