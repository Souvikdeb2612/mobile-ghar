/**
 * The shop's own sales sheet (SPEC §3.8): a workbook with several sheets, a
 * sale per row, cash sales and finance sales without EMI details mixed in,
 * catch-all choices ("Others", "Other Finance") and EMIs paid in advance
 * (SPEC §3.3). Synthetic data only.
 */
import { asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { brands, emiPlans, importJobs, purchases } from "@/server/db/schema";
import { autoMap } from "@/server/imports/fields";
import { parseImportFile } from "@/server/imports/parse";
import { changeImportSheet, confirmImport, createImportJob, executeImportJob, getImportJob, runDryRun } from "@/server/imports/run";
import { updatePaidAmount } from "@/server/services/emis";
import { freshDatabase, type TestContext } from "../support/db";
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
    sale(2, { "Purchase Date": "2026-10-26", Brand: "Vivo", "Phone Model": "Y29", ...finance("HDB Financial Services"), "Selling Price (₹)": 18999, "Down Payment (₹)": 1297, "IMEI / Serial": Number(imei[1]), ...emi(3283, 6, filledLater ? 1 : undefined) }),
    sale(3, { "Purchase Date": "2026-10-27", Brand: "Samsung", "Phone Model": "Galaxy M15", "Sale Type": "Cash", "Selling Price (₹)": 13999, "IMEI / Serial": Number(imei[2]) }),
    sale(4, { "Purchase Date": "2026-10-27", Brand: "Vivo", "Phone Model": "T4", ...finance("Bajaj Finance"), "Selling Price (₹)": 21999, "Down Payment (₹)": 3000, "IMEI / Serial": Number(imei[3]), ...(filledLater ? emi(1500, 6, 1) : {}) }),
    sale(5, { "Purchase Date": "2026-10-28", Brand: "Samsung", "Phone Model": "Galaxy A07", ...finance("Other Finance"), "Selling Price (₹)": 9999, "Down Payment (₹)": 1000, "IMEI / Serial": Number(imei[4]), ...emi(1500, 6) }),
    sale(6, { "Purchase Date": "2026-10-28", Brand: "OTHERS", "Phone Model": "Feature Phone F1", "Sale Type": "Cash", "Selling Price (₹)": 1499 }),
    sale(7, { "Purchase Date": "2026-10-29", Brand: "Others", "Phone Model": "Vivo Y19", "Sale Type": "Cash", "Selling Price (₹)": 11999, "IMEI / Serial": Number(imei[5]) }),
    sale(8, { "Purchase Date": "2026-10-29", Brand: "Samsung", "Phone Model": "Galaxy A35", ...finance("Bajaj Finance"), "Selling Price (₹)": 30999, "Down Payment (₹)": 5000, "IMEI / Serial": Number(imei[6]) }),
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
    expect((await parseImportFile("shop.xlsx", book, "customers", "REWARDS")).headers[0]).toBe("VIP Card ID");
    await expect(parseImportFile("shop.xlsx", book, "customers", "Sheet9")).rejects.toThrow(/no sheet called "Sheet9"/);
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
    expect(mapping.vipCardNo).toBeUndefined();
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

  it("refuses a paid amount that leaves out the EMIs paid in advance", async () => {
    const plan = (await planFor("S/1"))!;
    await expect(updatePaidAmount(t.db, t.staff, plan.id, 2_375_00)).rejects.toThrow(/2 EMIs paid in advance/);
    await updatePaidAmount(t.db, t.staff, plan.id, 2_375_00 * 3);
    expect(await planFor("S/1")).toMatchObject({ paidAmountPaise: 2_375_00 * 3, nextDueDate: "2027-01-02" });
  });
});
