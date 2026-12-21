import { count } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";
import { POST } from "@/app/api/tally/sync/route";
import { customers, emiPlans, purchases } from "@/server/db/schema";
import { reportBrands, reportFilter, reportSale, reportSupplierVoucher, salesReport, supplierReport } from "@/server/services/reports";
import { pairCompany } from "@/server/tally/sync";
import { freshDatabase, type TestContext } from "../support/db";

const date = "2026-11-06";
const company = "Report Store";
const stock = {
  guid: "purchase-712", revision: 1, date, voucherNo: "P/712", supplierReference: "SUP/712",
  supplier: "Test Supplier", cancelled: false, gross: 23600,
  items: [{ name: "Vivo Y21", quantity: 2, rate: 10000, value: 20000, imeis: [] }],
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

  expect(await supplierSync({ ...stock, revision: 2, gross: 25000 })).toMatchObject({ review: 1 });
  expect(await supplierSync({ ...stock, revision: 2, gross: 24000 })).toMatchObject({ unchanged: 1 });
  expect((await supplierReport(ctx.db, f, brandList)).groups).toHaveLength(0);

  expect(await supplierSync({ ...stock, revision: 3, cancelled: true, supplier: "", items: [] })).toMatchObject({ cancelled: 1 });
  const cancelled = await supplierReport(ctx.db, f, brandList);
  expect(cancelled.groups).toHaveLength(0);
  expect(cancelled.vouchers).toMatchObject([{ id, supplier: "Test Supplier", status: "cancelled" }]);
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
