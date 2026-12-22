/**
 * Finance and cash for a customer, from the Tally journals that settle the
 * ledger their bills were made out to (docs/decisions.md, 2026-12-22).
 *
 * A bill synced from Tally keeps its Party A/c. When that is the customer's own
 * ledger, the journals crediting it in the same company show how the bill was
 * paid. A ledger used for more than one customer's bills
 * isn't read, so one customer's payments never show on another's page.
 */
import { and, asc, eq, isNotNull, or, sql } from "drizzle-orm";
import {
  isCustomerLedger,
  lenderLookup,
  splitJournal,
  sumSplits,
  type JournalSplit,
  type SplitTotals,
} from "@/lib/payment-split";
import type { DbOrTx } from "../db";
import { lenders, purchases, tallyJournals, tallyReceipts, tallySources } from "../db/schema";

export type PurchaseRef = { id: number; billNo: string; paymentType: "cash" | "finance"; archivedAt: Date | null };

export type CustomerLedger = {
  sourceId: number;
  company: string;
  ledger: string;
  /** Bills from another customer use this ledger too, so its journals aren't shown. */
  shared: boolean;
  purchaseIds: number[];
};

export type CustomerJournal = JournalSplit & {
  id: number;
  company: string;
  ledger: string;
  voucherNo: string;
  date: string;
  narration: string;
};

export type CustomerPayments = {
  ledgers: CustomerLedger[];
  journals: CustomerJournal[];
  totals: SplitTotals;
  lenderNames: Map<number, string>;
  /** Bills recorded here as cash although their journals show a lender's money. */
  recordedAsCash: Array<{ purchaseId: number; billNo: string; lenders: string[] }>;
};

/** Null when none of the customer's bills came from Tally through their own ledger. */
export async function customerPayments(db: DbOrTx, customerId: number, rows: PurchaseRef[]): Promise<CustomerPayments | null> {
  const live = rows.filter((p) => !p.archivedAt);
  if (!live.length) return null;
  const receipts = await db
    .select({ sourceId: tallyReceipts.sourceId, company: tallySources.company, ledger: tallyReceipts.partyLedger, links: tallyReceipts.links })
    .from(tallyReceipts)
    .innerJoin(tallySources, eq(tallySources.id, tallyReceipts.sourceId))
    .where(and(
      eq(tallyReceipts.status, "saved"),
      isNotNull(tallyReceipts.partyLedger),
      // One containment test per purchase, so the links index is used.
      or(...live.map((p) => sql`${tallyReceipts.links} @> ${JSON.stringify([{ id: p.id }])}::jsonb`)),
    ));
  if (!receipts.length) return null;

  const lenderRows = await db.select({ id: lenders.id, name: lenders.name, aliases: lenders.aliases }).from(lenders).orderBy(lenders.id);
  const lookup = lenderLookup(lenderRows);
  const liveIds = new Set(live.map((p) => p.id));
  const byLedger = new Map<string, CustomerLedger>();
  for (const r of receipts) {
    if (!r.ledger || !isCustomerLedger(r.ledger, lookup)) continue;
    const key = `${r.sourceId}\u0000${r.ledger.toLowerCase()}`;
    const entry = byLedger.get(key) ?? { sourceId: r.sourceId, company: r.company, ledger: r.ledger, shared: false, purchaseIds: [] };
    for (const link of r.links) if (liveIds.has(link.id) && !entry.purchaseIds.includes(link.id)) entry.purchaseIds.push(link.id);
    byLedger.set(key, entry);
  }
  const ledgers = [...byLedger.values()];
  if (!ledgers.length) return null;

  const journals: CustomerJournal[] = [];
  for (const l of ledgers) {
    const owners = await db.execute<{ customer_id: number }>(sql`
      select distinct p.customer_id
      from ${tallyReceipts} r
      cross join lateral jsonb_array_elements(r.links) link
      join ${purchases} p on p.id = (link->>'id')::int
      where r.source_id = ${l.sourceId} and lower(r.party_ledger) = ${l.ledger.toLowerCase()} and r.status = 'saved'`);
    l.shared = owners.rows.some((o) => Number(o.customer_id) !== customerId);
    if (l.shared) continue;
    const rowsForLedger = await db
      .select()
      .from(tallyJournals)
      .where(and(
        eq(tallyJournals.sourceId, l.sourceId),
        eq(tallyJournals.status, "saved"),
        sql`${tallyJournals.ledgers} @> array[${l.ledger.trim().replace(/\s+/g, " ").toLowerCase()}]::text[]`,
      ))
      .orderBy(asc(tallyJournals.voucherDate), asc(tallyJournals.id));
    for (const j of rowsForLedger) {
      const split = splitJournal(j.entries, l.ledger, lookup);
      if (!split) continue;
      journals.push({ ...split, id: j.id, company: l.company, ledger: l.ledger, voucherNo: j.voucherNo, date: j.voucherDate, narration: j.narration });
    }
  }

  const lenderNames = lookup.nameById;
  const recordedAsCash: CustomerPayments["recordedAsCash"] = [];
  for (const l of ledgers) {
    if (l.shared) continue;
    const own = journals.filter((j) => j.ledger === l.ledger && j.company === l.company);
    const lenderIds = [...new Set(own.flatMap((j) => j.lines.filter((x) => x.kind === "finance" && x.amountPaise > 0).map((x) => x.lenderId!)))];
    if (!lenderIds.length) continue;
    const bills = live.filter((p) => l.purchaseIds.includes(p.id));
    if (bills.some((p) => p.paymentType === "finance")) continue;
    const seen = new Set<string>();
    for (const p of bills) {
      if (seen.has(p.billNo)) continue;
      seen.add(p.billNo);
      recordedAsCash.push({ purchaseId: p.id, billNo: p.billNo, lenders: lenderIds.map((id) => lenderNames.get(id) ?? "a lender") });
    }
  }

  return { ledgers, journals, totals: sumSplits(journals), lenderNames, recordedAsCash };
}
