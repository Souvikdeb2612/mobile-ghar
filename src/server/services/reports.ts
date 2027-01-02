import { and, between, count, desc, eq, ilike, isNotNull, isNull, lte, or, sql, sum } from "drizzle-orm";
import { isPlainDate, todayIST } from "@/lib/dates";
import { brandMatcher, findBrandInText } from "@/lib/list-match";
import { costTotals, saleCost, unitCostsByImei, type UnitCost } from "@/lib/purchase-cost";
import type { Db } from "../db";
import { brands, customers, emiPlans, lenders, purchases, tallySources, tallySupplierVouchers } from "../db/schema";

const PAGE_SIZE = 20;

export type ReportFilter = {
  from: string;
  to: string;
  q: string;
  brand: number | "unknown" | null;
  lender: number | null;
  salesPage: number;
  financePage: number;
  purchasePage: number;
  journalPage: number;
  paymentPage: number;
};

function positiveInteger(raw: unknown): number | null {
  if (typeof raw !== "string" || !/^[1-9]\d*$/.test(raw)) return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value <= 2147483647 ? value : null;
}

export function reportFilter(params: Record<string, string | string[] | undefined>, today = todayIST()): ReportFilter {
  return {
    from: isPlainDate(params.from) && params.from >= "1900-01-01" ? params.from : today.slice(0, 7) + "-01",
    to: isPlainDate(params.to) && params.to >= "1900-01-01" ? params.to : today,
    q: typeof params.q === "string" ? params.q.trim().slice(0, 100) : "",
    brand: params.brand === "unknown" ? "unknown" : positiveInteger(params.brand),
    lender: positiveInteger(params.lender),
    salesPage: positiveInteger(params.salesPage) ?? 1,
    financePage: positiveInteger(params.financePage) ?? 1,
    purchasePage: positiveInteger(params.purchasePage) ?? 1,
    journalPage: positiveInteger(params.journalPage) ?? 1,
    paymentPage: positiveInteger(params.paymentPage) ?? 1,
  };
}

export function windowFor(total: number, requested: number) {
  const page = Math.min(requested, Math.max(1, Math.ceil(total / PAGE_SIZE)));
  return { total, page, pageSize: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE };
}

export function salesFrom(db: Db) {
  return db.select({
    id: purchases.id, date: purchases.purchaseDate, billNo: purchases.billNo, brand: brands.name,
    model: purchases.model, variant: purchases.variant, colour: purchases.colour,
    amountPaise: purchases.amountPaise, customerId: customers.id, customer: customers.name,
    mobile: customers.mobile, imei1: purchases.imei1, imei2: purchases.imei2, payment: purchases.paymentType,
    lender: lenders.name, planId: emiPlans.id, downPaymentPaise: emiPlans.downPaymentPaise,
  }).from(purchases)
    .innerJoin(customers, eq(customers.id, purchases.customerId))
    .leftJoin(brands, eq(brands.id, purchases.brandId))
    .leftJoin(lenders, eq(lenders.id, purchases.lenderId))
    .leftJoin(emiPlans, and(eq(emiPlans.purchaseId, purchases.id), isNull(emiPlans.archivedAt)));
}

/** Unit costs of phones bought on saved supplier vouchers up to a date, by IMEI. */
export async function unitCosts(db: Db, upTo: string) {
  const vouchers = await db.select({ id: tallySupplierVouchers.id, voucherDate: tallySupplierVouchers.voucherDate,
    invoicePaise: tallySupplierVouchers.invoicePaise, items: tallySupplierVouchers.items,
  }).from(tallySupplierVouchers).where(and(
    eq(tallySupplierVouchers.status, "saved"), lte(tallySupplierVouchers.voucherDate, upTo),
    sql`jsonb_path_exists(${tallySupplierVouchers.items}, '$[*].imeis[*]')`,
  ));
  return unitCostsByImei(vouchers);
}

function withCost<T extends { date: string; imei1: string | null; imei2: string | null }>(rows: T[], costs: Map<string, UnitCost[]>) {
  return rows.map((row) => ({ ...row, costPaise: saleCost(row, costs)?.costPaise ?? null }));
}

/** Newest first. */
export const salesOrder = [desc(purchases.purchaseDate), desc(purchases.id)];

/** The sales a report's dates, brand and search select. */
export function salesWhere(f: ReportFilter) {
  const pattern = "%" + f.q.replace(/[\\%_]/g, "\\$&") + "%";
  const digits = f.q.replace(/[+\s().-]/g, "");
  const mobilePattern = digits.length && /^\d+$/.test(digits) ? "%" + digits + "%" : null;
  return and(
    isNull(purchases.archivedAt), isNull(customers.archivedAt), between(purchases.purchaseDate, f.from, f.to),
    f.brand === "unknown" ? isNull(purchases.brandId) : f.brand ? eq(purchases.brandId, f.brand) : undefined,
    f.q ? or(
      ilike(brands.name, pattern), ilike(purchases.model, pattern), ilike(customers.name, pattern), ilike(purchases.billNo, pattern),
      mobilePattern ? or(ilike(customers.mobile, mobilePattern), ilike(customers.altMobile, mobilePattern),
        ilike(purchases.imei1, mobilePattern), ilike(purchases.imei2, mobilePattern)) : undefined,
    ) : undefined,
  );
}

export async function salesReport(db: Db, f: ReportFilter) {
  const where = salesWhere(f);
  const financeFilter = and(where, eq(purchases.paymentType, "finance"));
  const financeWhere = and(financeFilter, f.lender ? eq(purchases.lenderId, f.lender) : undefined);
  const [rawGroups, [{ total } = { total: 0 }], financeGroups, [{ total: financeTotal } = { total: 0 }], costs, imeiSales] = await Promise.all([
    db.select({ brandId: purchases.brandId, brand: brands.name,
      pieces: sql<number>`count(*) filter (where ${purchases.isPhone})`.mapWith(Number),
      valuePaise: sum(purchases.amountPaise).mapWith(Number),
    }).from(purchases).innerJoin(customers, eq(customers.id, purchases.customerId))
      .leftJoin(brands, eq(brands.id, purchases.brandId)).where(where)
      .groupBy(purchases.brandId, brands.name).orderBy(desc(sum(purchases.amountPaise)), brands.name),
    db.select({ total: count() }).from(purchases).innerJoin(customers, eq(customers.id, purchases.customerId))
      .leftJoin(brands, eq(brands.id, purchases.brandId)).where(where),
    db.select({ lenderId: purchases.lenderId, lender: lenders.name, sales: count(),
      downPayments: count(emiPlans.downPaymentPaise), amountPaise: sum(emiPlans.downPaymentPaise).mapWith(Number),
    }).from(purchases).innerJoin(customers, eq(customers.id, purchases.customerId))
      .leftJoin(brands, eq(brands.id, purchases.brandId)).leftJoin(lenders, eq(lenders.id, purchases.lenderId))
      .leftJoin(emiPlans, and(eq(emiPlans.purchaseId, purchases.id), isNull(emiPlans.archivedAt)))
      .where(financeFilter).groupBy(purchases.lenderId, lenders.name).orderBy(lenders.name),
    db.select({ total: count() }).from(purchases).innerJoin(customers, eq(customers.id, purchases.customerId))
      .leftJoin(brands, eq(brands.id, purchases.brandId)).where(financeWhere),
    unitCosts(db, f.to),
    db.select({ brandId: purchases.brandId, date: purchases.purchaseDate, imei1: purchases.imei1, imei2: purchases.imei2,
      amountPaise: purchases.amountPaise,
    }).from(purchases).innerJoin(customers, eq(customers.id, purchases.customerId))
      .leftJoin(brands, eq(brands.id, purchases.brandId)).where(and(where, isNotNull(purchases.imei1))),
  ]);
  const byBrand = new Map<number | null, typeof imeiSales>();
  for (const sale of imeiSales) {
    const list = byBrand.get(sale.brandId) ?? [];
    list.push(sale);
    byBrand.set(sale.brandId, list);
  }
  const groups = rawGroups.map((group) => ({ ...group, ...costTotals(byBrand.get(group.brandId) ?? [], costs) }));
  const salesWindow = windowFor(total, f.salesPage);
  const financeWindow = windowFor(financeTotal, f.financePage);
  const [sales, finance] = await Promise.all([
    salesFrom(db).where(where).orderBy(...salesOrder)
      .limit(salesWindow.pageSize).offset(salesWindow.offset),
    salesFrom(db).where(financeWhere).orderBy(...salesOrder)
      .limit(financeWindow.pageSize).offset(financeWindow.offset),
  ]);
  return { groups, sales: withCost(sales, costs), salesWindow, financeGroups, finance, financeWindow };
}

export async function reportSale(db: Db, id: number) {
  const [sale] = await salesFrom(db).where(and(eq(purchases.id, id), isNull(purchases.archivedAt), isNull(customers.archivedAt)));
  if (!sale) return null;
  const lines = await salesFrom(db).where(and(
    eq(purchases.customerId, sale.customerId), eq(purchases.billNo, sale.billNo),
    eq(purchases.purchaseDate, sale.date), isNull(purchases.archivedAt),
  )).orderBy(purchases.id);
  return { sale, lines: withCost(lines, await unitCosts(db, sale.date)) };
}

export async function reportBrands(db: Db) {
  return db.select({ id: brands.id, name: brands.name, aliases: brands.aliases }).from(brands).orderBy(brands.name);
}

export async function supplierReport(db: Db, f: ReportFilter, brandList: Awaited<ReturnType<typeof reportBrands>>) {
  const [vouchers, sources] = await Promise.all([
    db.select().from(tallySupplierVouchers).where(between(tallySupplierVouchers.voucherDate, f.from, f.to))
      .orderBy(desc(tallySupplierVouchers.voucherDate), desc(tallySupplierVouchers.id)),
    db.select({ company: tallySources.company, start: tallySources.purchaseStartDate,
      lastSale: tallySources.lastSyncAt, lastPurchase: tallySources.lastPurchaseSyncAt,
      connected: sql<boolean>`${tallySources.tokenHash} is not null`,
    }).from(tallySources).orderBy(tallySources.company),
  ]);
  const matcher = brandMatcher(brandList);
  const names = new Map(brandList.map((brand) => [brand.id, brand.name]));
  const groups = new Map<number | null, { brandId: number | null; brand: string; quantity: number; amountPaise: number }>();
  const matched: Array<(typeof vouchers)[number] & { quantity: number | null }> = [];
  const needle = f.q.toLowerCase();
  for (const voucher of vouchers) {
    const commonMatch = !needle || [voucher.supplier, voucher.voucherNo, voucher.supplierReference]
      .some((value) => value?.toLowerCase().includes(needle));
    const items = voucher.items.flatMap((item) => {
      const brandId = findBrandInText(item.name, matcher);
      const brand = names.get(brandId ?? -1) ?? "Unassigned";
      if (f.brand === "unknown" ? brandId !== null : f.brand !== null && f.brand !== brandId) return [];
      if (!commonMatch && ![item.name, brand, ...item.imeis].some((value) => value.toLowerCase().includes(needle))) return [];
      return [{ ...item, brandId, brand }];
    });
    if (items.length === 0 && !(voucher.items.length === 0 && f.brand === null && commonMatch)) continue;
    const quantity = voucher.items.length && voucher.items.every((item) => item.quantity !== null)
      ? voucher.items.reduce((total, item) => total + (item.quantity ?? 0), 0) : null;
    matched.push({ ...voucher, quantity });
    if (voucher.status !== "saved") continue;
    for (const item of items) {
      const group = groups.get(item.brandId) ?? { brandId: item.brandId, brand: item.brand, quantity: 0, amountPaise: 0 };
      group.quantity += item.quantity ?? 0;
      group.amountPaise += item.amountPaise ?? 0;
      groups.set(item.brandId, group);
    }
  }
  const window = windowFor(matched.length, f.purchasePage);
  return { sources, groups: [...groups.values()].sort((a, b) => b.amountPaise - a.amountPaise),
    vouchers: matched.slice(window.offset, window.offset + window.pageSize), window };
}

export async function reportSupplierVoucher(db: Db, id: number) {
  const [row] = await db.select({ voucher: tallySupplierVouchers, company: tallySources.company })
    .from(tallySupplierVouchers).innerJoin(tallySources, eq(tallySources.id, tallySupplierVouchers.sourceId))
    .where(eq(tallySupplierVouchers.id, id));
  return row ?? null;
}

export async function dailyPhoneMargin(db: Db, day: string) {
  const sales = await db.select({
    date: purchases.purchaseDate, imei1: purchases.imei1,
    imei2: purchases.imei2, amountPaise: purchases.amountPaise,
  }).from(purchases).innerJoin(customers, eq(customers.id, purchases.customerId))
    .where(and(eq(purchases.purchaseDate, day), eq(purchases.isPhone, true),
      isNull(purchases.archivedAt), isNull(customers.archivedAt)));
  const costs = sales.length ? await unitCosts(db, day) : new Map<string, UnitCost[]>();
  return { pieces: sales.length, ...costTotals(sales, costs) };
}
