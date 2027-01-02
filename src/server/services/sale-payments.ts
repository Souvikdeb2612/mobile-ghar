/**
 * How the sales in a report were paid, from the Tally bill's Party A/c and the
 * journals that settle it (src/lib/sale-payment.ts). Journals are matched to
 * bills by the Finance report's rule, so the two reports agree, and whatever
 * their date: a sale is often settled after the reported dates.
 */
import { and, arrayOverlaps, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { isCustomerLedger, ledgerMatchKey, lenderLookup, splitJournal, sumSplits, type JournalSplit } from "@/lib/payment-split";
import { salePayment, type SalePayment } from "@/lib/sale-payment";
import type { Db } from "../db";
import { lenders, purchases, tallyJournals, tallyReceipts } from "../db/schema";
import { ledgerOwners, ownerKey, settledBill, settledLedgers } from "./finance-report";

/** The Tally bill, its total, and how many of its items are in the app. The amounts cover all of them. */
export type SaleRowPayment = SalePayment & { receiptId: number; billPaise: number; billItems: number; cardPaise?:number; explicitUpi?:number; unknownLender?:boolean };

/** By purchase id. Purchases that didn't come through Tally sync are left out. */
export async function salePayments(db: Db, purchaseIds: number[]): Promise<Map<number, SaleRowPayment>> {
  const result = new Map<number, SaleRowPayment>();
  if (!purchaseIds.length) return result;
  const [receipts, lenderRows] = await Promise.all([
    db.select({ id: tallyReceipts.id, sourceId: tallyReceipts.sourceId, ledger: tallyReceipts.partyLedger, links: tallyReceipts.links })
      .from(tallyReceipts)
      .where(and(
        // A bill held for review keeps the version that was saved.
        ne(tallyReceipts.status, "cancelled"),
        // One pass over the bills: a report can ask about every sale in a year.
        sql`exists (select 1 from jsonb_array_elements(${tallyReceipts.links}) link where (link->>'id')::int = any(${sql.param(purchaseIds)}::int[]))`,
      ))
      .orderBy(desc(tallyReceipts.id)),
    db.select({ id: lenders.id, name: lenders.name, aliases: lenders.aliases }).from(lenders).orderBy(lenders.id),
  ]);
  if (!receipts.length) return result;
  const lookup = lenderLookup(lenderRows);

  const lines = new Map((await db
    .select({ id: purchases.id, amountPaise: purchases.amountPaise, archivedAt: purchases.archivedAt })
    .from(purchases)
    .where(inArray(purchases.id, [...new Set(receipts.flatMap((r) => r.links.map((l) => l.id)))])))
    .map((p) => [p.id, p]));

  const customerLedgers = [...new Set(receipts.flatMap((r) => (r.ledger && isCustomerLedger(r.ledger, lookup) ? [ledgerMatchKey(r.ledger)] : [])))];
  const journals = customerLedgers.length
    ? await db.select({ sourceId: tallyJournals.sourceId, date: tallyJournals.voucherDate, entries: tallyJournals.entries, ledgers: tallyJournals.ledgers })
        .from(tallyJournals)
        .where(and(eq(tallyJournals.status, "saved"), arrayOverlaps(tallyJournals.ledgers, customerLedgers)))
    : [];
  // Every ledger in those journals, so one that settles two customers at once is recognised.
  const owners = await ledgerOwners(db, [...new Set([...customerLedgers, ...journals.flatMap((j) => j.ledgers)])]);

  const splits = new Map<number, JournalSplit[]>();
  for (const j of journals) {
    const matched = settledLedgers(j, owners, lookup);
    for (const { ledger, owner } of matched) {
      const split = splitJournal(j.entries, ledger, lookup);
      const bill = split && settledBill(owner.bills, j.date, split.settledPaise);
      if (!bill) continue;
      const list = splits.get(bill.receiptId) ?? [];
      list.push(matched.length === 1 ? split : { ...split, split: false, lines: [] });
      splits.set(bill.receiptId, list);
    }
  }

  const wanted = new Set(purchaseIds);
  for (const r of receipts) {
    const items = r.links.flatMap((l) => lines.get(l.id) ?? []);
    const owner = r.ledger ? owners.get(ownerKey(r.sourceId, r.ledger)) : undefined;
    const billPaise = items.reduce((n, p) => n + p.amountPaise, 0);
    const payment = salePayment({
      partyLedger: r.ledger,
      totalPaise: billPaise,
      onlyBill: new Set(owner?.bills.filter((b) => !b.archived).map((b) => b.receiptId)).size <= 1,
      shared: (owner?.customerIds.size ?? 0) > 1,
      splits: splits.get(r.id) ?? [],
    }, lookup);
    const totals=sumSplits(splits.get(r.id)??[]);
    const linesPaid=totals.paidBy.length?totals.paidBy:[{ledger:r.ledger??"",amountPaise:billPaise}];
    const cardPaise=linesPaid.filter(x=>/\bcard\b/i.test(x.ledger)&&!/\bupi\b/i.test(x.ledger)).reduce((a,b)=>a+b.amountPaise,0);
    const explicitUpi=linesPaid.filter(x=>/\bupi\b/i.test(x.ledger)&&!/\bcard\b/i.test(x.ledger)).reduce((a,b)=>a+b.amountPaise,0);
    const billItems = items.filter((p) => !p.archivedAt).length;
    for (const p of items) if (wanted.has(p.id) && !result.has(p.id)) result.set(p.id, { ...payment, receiptId: r.id, billPaise, billItems, ...(cardPaise?{cardPaise}:{}), ...(explicitUpi&&payment.status==="split"&&explicitUpi!==payment.upiPaise?{explicitUpi}:{}), ...(totals.unknownFinancePaise?{unknownLender:true}:{}) });
  }
  return result;
}
