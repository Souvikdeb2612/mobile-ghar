/**
 * The search box (SPEC §3.2). Must answer in under a second with 30,000
 * customers: exact lookups use unique indexes, names use the trigram index.
 */
import { and, desc, eq, isNull, or, sql } from "drizzle-orm";
import { formatImei } from "@/lib/imei";
import { formatMobile } from "@/lib/phone";
import { billTail, classifySearch, type SearchQuery } from "@/lib/search-query";
import type { DbOrTx } from "../db";
import { brands, customers, purchases, vouchers } from "../db/schema";

export type SearchResult = {
  customerId: number;
  name: string;
  mobile: string;
  matchedOn: string;
  purchaseId?: number;
};

const likeEscape = (s: string) => s.replace(/[\\%_]/g, (m) => `\\${m}`);

/**
 * A bill number as typed: the whole number, or its end. "1234" and "SIL/1234"
 * both find MG/SIL/1234, using the index on the bill number's last part.
 */
function billMatches(code: string) {
  const tail = billTail(code);
  if (!tail) return eq(purchases.billNo, code);
  return or(
    eq(purchases.billNo, code),
    and(
      sql`ltrim(regexp_replace(${purchases.billNo}, '^.*[/-]', ''), '0') = ${tail}`,
      /[/-]/.test(code) ? sql`${purchases.billNo} like ${`%${likeEscape(code)}`}` : undefined,
    ),
  );
}

async function byCode(db: DbOrTx, code: string): Promise<SearchResult[]> {
  const [bills, vipCards, voucherCards] = await Promise.all([
    db
      .select({
        customerId: customers.id,
        name: customers.name,
        mobile: customers.mobile,
        purchaseId: purchases.id,
        billNo: purchases.billNo,
        model: purchases.model,
        brandName: brands.name,
      })
      .from(purchases)
      .innerJoin(customers, eq(customers.id, purchases.customerId))
      .leftJoin(brands, eq(brands.id, purchases.brandId))
      .where(and(billMatches(code), isNull(customers.archivedAt)))
      .orderBy(desc(purchases.purchaseDate), desc(purchases.id))
      .limit(20),
    db
      .select({ customerId: customers.id, name: customers.name, mobile: customers.mobile })
      .from(customers)
      .where(and(eq(customers.vipCardNo, code), isNull(customers.archivedAt))),
    db
      .select({ customerId: customers.id, name: customers.name, mobile: customers.mobile, status: vouchers.status })
      .from(vouchers)
      .innerJoin(customers, eq(customers.id, vouchers.customerId))
      .where(and(eq(vouchers.cardNo, code), isNull(customers.archivedAt))),
  ]);
  return [
    ...bills.map((b) => ({
      customerId: b.customerId,
      name: b.name,
      mobile: b.mobile,
      purchaseId: b.purchaseId,
      matchedOn: `Bill ${b.billNo}${b.model ? ` · ${[b.brandName, b.model].filter(Boolean).join(" ")}` : ""}`,
    })),
    ...vipCards.map((c) => ({ ...c, matchedOn: `VIP card ${code}` })),
    ...voucherCards.map((c) => ({ customerId: c.customerId, name: c.name, mobile: c.mobile, matchedOn: `Voucher card ${code} (${c.status})` })),
  ];
}

export async function search(db: DbOrTx, raw: string): Promise<{ query: SearchQuery; results: SearchResult[] }> {
  const query = classifySearch(raw);
  let results: SearchResult[] = [];
  switch (query.kind) {
    case "empty":
      break;
    case "mobile": {
      const rows = await db
        .select({ customerId: customers.id, name: customers.name, mobile: customers.mobile, altMobile: customers.altMobile })
        .from(customers)
        .where(and(or(eq(customers.mobile, query.mobile), eq(customers.altMobile, query.mobile)), isNull(customers.archivedAt)));
      results = rows.map((r) => ({
        customerId: r.customerId,
        name: r.name,
        mobile: r.mobile,
        matchedOn: r.mobile === query.mobile ? `Mobile ${formatMobile(query.mobile)}` : `Alternate mobile ${formatMobile(query.mobile)}`,
      }));
      break;
    }
    case "imei": {
      const rows = await db
        .select({
          customerId: customers.id,
          name: customers.name,
          mobile: customers.mobile,
          purchaseId: purchases.id,
          billNo: purchases.billNo,
          model: purchases.model,
          brandName: brands.name,
        })
        .from(purchases)
        .innerJoin(customers, eq(customers.id, purchases.customerId))
        .leftJoin(brands, eq(brands.id, purchases.brandId))
        .where(and(or(eq(purchases.imei1, query.imei), eq(purchases.imei2, query.imei)), isNull(customers.archivedAt)));
      results = rows.map((r) => ({
        customerId: r.customerId,
        name: r.name,
        mobile: r.mobile,
        purchaseId: r.purchaseId,
        matchedOn: `IMEI ${formatImei(query.imei)} · ${[r.brandName, r.model].filter(Boolean).join(" ") || "item"} · bill ${r.billNo}`,
      }));
      break;
    }
    case "code":
      results = await byCode(db, query.code);
      break;
    case "name": {
      const pattern = `%${likeEscape(query.name)}%`;
      const rows = await db
        .select({ customerId: customers.id, name: customers.name, mobile: customers.mobile })
        .from(customers)
        .where(and(sql`${customers.name} ilike ${pattern}`, isNull(customers.archivedAt)))
        .orderBy(desc(sql`similarity(${customers.name}, ${query.name})`), customers.name)
        .limit(50);
      results = rows.map((r) => ({ ...r, matchedOn: "Name" }));
      if (results.length === 0 && /\d/.test(query.name)) {
        results = await byCode(db, query.name.replace(/\s+/g, "").toUpperCase());
      }
      break;
    }
  }
  return { query, results };
}
