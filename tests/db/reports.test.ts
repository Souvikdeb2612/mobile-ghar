import { count, desc, eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";
import { POST } from "@/app/api/tally/sync/route";
import { auditLog, customers, emiPlans, purchases, tallySupplierVouchers } from "@/server/db/schema";
import { reportBrands, reportFilter, reportSale, reportSupplierVoucher, salesReport, supplierReport } from "@/server/services/reports";
import { pairCompany } from "@/server/tally/sync";
import { freshDatabase, type TestContext } from "../support/db";

const date = "2026-11-06";
const company = "Report Store";
const stock = {
  guid: "purchase-712", revision: 1, date, voucherNo: "P/712", supplierReference: "SUP/712",
  supplier: "Test Supplier", cancelled: false, gross: 23600 as number | null,
  items: [{ name: "Vivo Y21", quantity: 2, rate: 10000, value: 20000, imeis: [] as string[] }],
};

let ctx: TestContext;
let key: string;
beforeAll(async () => {
  ctx = await freshDatabase();
  key = await pairCompany(ctx.db, ctx.admin, company, date);
});
afterAll(() => ctx.close());

async function supplierSync(voucher: typeof stock) {
  const response = await POST(new Request("https://example.invalid/api/tally/sync", {
    method: "POST",
    headers: { authorization: "Bearer " + key, "content-type": "application/json" },
    body: JSON.stringify({ company, supplierPurchases: [voucher] }),
  }));
  expect(response.status).toBe(200);
  return response.json();
}

it("reconciles supplier vouchers separately from sales and updates reports on newer revisions", async () => {
  const f = reportFilter({ q: "Vivo" }, date);
  const brandList = await reportBrands(ctx.db);
  expect(await supplierSync(stock)).toMatchObject({ saved: 1 });
  expect(await supplierSync(stock)).toMatchObject({ unchanged: 1 });

  const initial = await supplierReport(ctx.db, f, brandList);
  expect(initial.sources[0]?.lastPurchase).toBeInstanceOf(Date);
  expect(initial.groups).toMatchObject([{ brand: "Vivo", quantity: 2, amountPaise: 2000000 }]);
  expect(initial.vouchers).toMatchObject([{ supplier: "Test Supplier", invoicePaise: 2360000, status: "saved" }]);
  const id = initial.vouchers[0]!.id;
  expect(await reportSupplierVoucher(ctx.db, id)).toMatchObject({ company, voucher: { supplierReference: "SUP/712" } });
  expect(await ctx.db.select({ count: count() }).from(purchases)).toEqual([{ count: 0 }]);

  expect(await supplierSync({ ...stock, revision: 2, gross: 24000 })).toMatchObject({ saved: 1 });
  expect(await supplierSync(stock)).toMatchObject({ unchanged: 1 });
  expect((await supplierReport(ctx.db, f, brandList)).vouchers).toMatchObject([{ id, invoicePaise: 2400000 }]);

  // The latest read wins when Tally keeps the same revision.
  expect(await supplierSync({ ...stock, revision: 2, gross: 25000 })).toMatchObject({ saved: 1 });
  expect((await supplierReport(ctx.db, f, brandList)).vouchers).toMatchObject([{ id, invoicePaise: 2500000, status: "saved" }]);
  expect(await supplierSync({ ...stock, revision: 1, gross: 26000 })).toMatchObject({ unchanged: 1 });
  expect((await supplierReport(ctx.db, f, brandList)).vouchers).toMatchObject([{ id, invoicePaise: 2500000 }]);

  expect(await supplierSync({ ...stock, revision: 3, cancelled: true, supplier: "", items: [] })).toMatchObject({ cancelled: 1 });
  const cancelled = await supplierReport(ctx.db, f, brandList);
  expect(cancelled.groups).toHaveLength(0);
  expect(cancelled.vouchers).toMatchObject([{ id, supplier: "Test Supplier", status: "cancelled" }]);
});

it("logs what changed on a supplier voucher re-read at the same revision", async () => {
  const voucher = { ...stock, guid: "same-revision", items: [
    { name: "Vivo Y21", quantity: 1, rate: 10000, value: 10000, imeis: ["352099005000014"] },
    { name: "Vivo Y21", quantity: 1, rate: 10000, value: 10000, imeis: ["352099005000022"] },
  ] };
  await supplierSync(voucher);
  const reread = { ...voucher, voucherNo: "P/713", items: [voucher.items[0]!, { ...voucher.items[1]!, rate: 9999 }] };
  expect(await supplierSync(reread)).toMatchObject({ saved: 1 });
  expect(await supplierSync(reread)).toMatchObject({ unchanged: 1 });
  const [entry] = await ctx.db.select().from(auditLog).where(eq(auditLog.entity, "tally_supplier_voucher"))
    .orderBy(desc(auditLog.id)).limit(1);
  expect(entry!.before).toEqual({ revision: 1, voucherNo: "P/712", items: [{ line: 2, ratePaise: 1000000 }] });
  expect(entry!.after).toEqual({ sourceId: expect.any(Number), revision: 1, status: "saved",
    voucherNo: "P/713", items: [{ line: 2, ratePaise: 999900 }] });
});

it("clears supplier vouchers held as conflicting before the latest read won, and still holds incomplete ones", async () => {
  const held = async (guid: string) => {
    await supplierSync({ ...stock, guid });
    const row = eq(tallySupplierVouchers.guid, guid);
    await ctx.db.update(tallySupplierVouchers).set({ status: "review",
      issue: "Conflicting versions. Re-save the purchase voucher in Tally." }).where(row);
    return async () => (await ctx.db.select().from(tallySupplierVouchers).where(row))[0];
  };
  const same = await held("held-same");
  expect(await supplierSync({ ...stock, guid: "held-same" })).toMatchObject({ saved: 1 });
  expect(await same()).toMatchObject({ status: "saved", issue: null, voucherNo: "P/712" });

  const different = await held("held-different");
  expect(await supplierSync({ ...stock, guid: "held-different", voucherNo: "P/900" })).toMatchObject({ saved: 1 });
  expect(await different()).toMatchObject({ status: "saved", issue: null, voucherNo: "P/900" });

  expect(await supplierSync({ ...stock, guid: "held-different", gross: null })).toMatchObject({ review: 1 });
  expect(await different()).toMatchObject({ status: "review", issue: "Check supplier, voucher number and total in Tally." });
  expect(await supplierSync({ ...stock, guid: "held-different", voucherNo:"P/900" })).toMatchObject({ saved: 1 });
  expect(await supplierSync({ ...stock, guid:"duplicate-number", voucherNo:"p / 900" })).toMatchObject({review:1});
});

it("recovers stock for the same voucher without creating duplicates or accepting unknown quantities", async () => {
  const original = { ...stock, guid: "ledger-stock", voucherNo: "P/ledger" };
  const where = eq(tallySupplierVouchers.guid, original.guid);
  const rows = () => ctx.db.select().from(tallySupplierVouchers).where(where);
  expect(await supplierSync({ ...original, items: [] })).toMatchObject({ review: 1 });
  const heldId = (await rows())[0]!.id;
  expect(await supplierSync({ ...original, items: [{ ...original.items[0]!, quantity: 0 }] })).toMatchObject({ review: 1 });
  expect(await supplierSync(original)).toMatchObject({ saved: 1 });
  expect(await supplierSync(original)).toMatchObject({ unchanged: 1 });
  expect(await rows()).toMatchObject([{ id: heldId, status: "saved", issue: null,
    items: [{ quantity: 2, amountPaise: 2000000 }] }]);
});

it("reports recorded phone sales and saved down payments with customer and invoice drill-down", async () => {
  const mobile = "+919000099888";
  const [buyer] = await ctx.db.insert(customers).values({ name: "Test Buyer", mobile }).returning();
  const [financed, cash] = await ctx.db.insert(purchases).values([
    { customerId: buyer!.id, brandId: ctx.brandId, purchaseDate: date, amountPaise: 2_000_000,
      model: "Galaxy demo", imei1: "352099005000006", billNo: "S/01", paymentType: "finance", lenderId: ctx.lenderId },
    { customerId: buyer!.id, brandId: ctx.brandId, purchaseDate: date, amountPaise: 50_000,
      model: "Case demo", isPhone: false, billNo: "S/01", paymentType: "cash" },
  ]).returning();
  await ctx.db.insert(emiPlans).values({
    purchaseId: financed!.id, lenderId: ctx.lenderId, downPaymentPaise: 400_000,
    emiAmountPaise: 200_000, tenureMonths: 8, firstDueDate: "2026-12-06", nextDueDate: "2026-12-06",
  });
  const filtered = await salesReport(ctx.db, reportFilter({ q: "+91 90000 99888" }, date));
  expect(filtered.groups).toMatchObject([{ brand: "Samsung", pieces: 1, valuePaise: 2_050_000 }]);
  expect(filtered.sales).toMatchObject([{ id: cash!.id }, { id: financed!.id }]);
  expect(filtered.financeGroups).toMatchObject([{ lender: "Bajaj Finance", downPayments: 1, amountPaise: 400_000 }]);
  expect(filtered.finance).toMatchObject([{ customer: "Test Buyer", billNo: "S/01", downPaymentPaise: 400_000 }]);
  expect(await reportSale(ctx.db, financed!.id)).toMatchObject({ sale: { billNo: "S/01" }, lines: [{ id: financed!.id }, { id: cash!.id }] });
});

it("costs sold phones from the supplier purchase with the same IMEI, GST included", async () => {
  const imei = "352099001761481";
  expect(await supplierSync({ ...stock, guid: "purchase-714", voucherNo: "P/714", gross: 23600,
    items: [{ name: "Galaxy cost demo", quantity: 2, rate: 10000, value: 20000, imeis: [imei, "490154203237518"] }] }))
    .toMatchObject({ saved: 1 });
  const [buyer] = await ctx.db.insert(customers).values({ name: "Cost Buyer", mobile: "+919000099777" }).returning();
  const [sold, other] = await ctx.db.insert(purchases).values([
    { customerId: buyer!.id, brandId: ctx.brandId, purchaseDate: date, amountPaise: 1_300_000,
      model: "Galaxy cost demo", imei1: imei, billNo: "S/02", paymentType: "cash" },
    { customerId: buyer!.id, brandId: ctx.brandId, purchaseDate: date, amountPaise: 900_000,
      model: "Galaxy older stock", imei1: "356938035643809", billNo: "S/02", paymentType: "cash" },
  ]).returning();

  const report = await salesReport(ctx.db, reportFilter({ q: "+919000099777" }, date));
  expect(report.groups).toMatchObject([{ brand: "Samsung", pieces: 2, costedPieces: 1, costPaise: 1_180_000, profitPaise: 120_000 }]);
  expect(report.sales).toMatchObject([{ id: other!.id, costPaise: null }, { id: sold!.id, costPaise: 1_180_000 }]);
  expect((await reportSale(ctx.db, sold!.id))?.lines).toMatchObject([{ costPaise: 1_180_000 }, { costPaise: null }]);
});
