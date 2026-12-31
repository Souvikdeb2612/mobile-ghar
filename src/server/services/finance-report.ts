import {providerIndex} from "@/lib/month-check";
/**
 * The Finance report from the Tally journals that settle customers' ledgers
 * (docs/decisions.md, 2026-12-22). The shop bills a finance sale to the
 * customer's own ledger, so the sale reads as cash; the journal that clears
 * that ledger shows the lender's contribution and what the customer paid.
 *
 * A journal counts when it settles exactly one customer's ledger (a Party A/c
 * of that customer's bills, in the same company, used by no other customer),
 * can be split, and has a lender or finance company line. Journals are
 * reported by their own date.
 */
import { and, between, desc, eq, sql } from "drizzle-orm";
import { heldBillForJournal, journalProviders, isCustomerLedger, ledgerMatchKey, lenderLookup, paidByMethod, splitJournal, sumSplits, type JournalLine, type LenderLookup, type PaidByMethod } from "@/lib/payment-split";
import { settlesInFull } from "@/lib/sale-payment";
import type { Db } from "../db";
import { lenders, tallyJournals, tallyReceipts } from "../db/schema";
import type { ReportFilter } from "./reports";

const PAGE_SIZE = 20;

export type FinancePayments = PaidByMethod;

const emptyPayments: FinancePayments = { cashPaise: 0, upiPaise: 0, pineLabsPaise: 0, paidPaise: 0 };

export type FinanceSettlement = FinancePayments & {
  journalId: number;
  date: string;
  voucherNo: string;
  customerId: number;
  customer: string | null;
  mobile: string;
  bill: { purchaseId: number; billNo: string } | null;
  /** Lender lines; lenderId is null for a finance company missing from the lender list. */
  lenders: Array<{ lenderId: number | null; name: string; amountPaise: number }>;
  lenderPaise: number;
};

export type FinanceGroup = FinancePayments & { lenderId: number | null; lender: string; settlements: number; lenderPaise: number };

/** One item of a bill. A bill with several items has one of these for each. */
type LedgerBill = { receiptId: number; purchaseId: number; amountPaise: number; billNo: string; date: string; brandId: number | null; archived: boolean };
export type LedgerOwner = { customerIds: Set<number>; customerId: number; customer: string | null; mobile: string; bills: LedgerBill[] };

export const ownerKey = (sourceId: number, ledger: string) => sourceId + "\u0000" + ledgerMatchKey(ledger);

/**
 * Whose bills use each ledger as their Party A/c, by ownerKey. Ledgers are given as ledgerMatchKey values.
 * A bill held for review counts once it's in the app, so its payment isn't taken for another bill's.
 */
export async function ledgerOwners(db: Db, ledgers: string[]): Promise<Map<string, LedgerOwner>> {
  const owners = new Map<string, LedgerOwner>();
  if (!ledgers.length) return owners;
  const rows = await db.execute<{
    receipt_id: number; source_id: number; ledger_key: string; purchase_id: number; amount_paise: number; bill_no: string; purchase_date: string;
    brand_id: number | null; customer_id: number; name: string | null; mobile: string; archived: boolean;
  }>(sql`
    select r.id as receipt_id, r.source_id, lower(regexp_replace(btrim(r.party_ledger), '\\s+', ' ', 'g')) as ledger_key,
      p.id as purchase_id, p.amount_paise, p.bill_no, p.purchase_date::text as purchase_date, p.brand_id, p.customer_id,
      c.name, c.mobile, (p.archived_at is not null or c.archived_at is not null) as archived
    from tally_receipts r
    cross join lateral jsonb_array_elements(r.links) link
    join purchases p on p.id = (link->>'id')::int
    join customers c on c.id = p.customer_id
    where r.status <> 'cancelled' and r.party_ledger is not null
      and lower(regexp_replace(btrim(r.party_ledger), '\\s+', ' ', 'g')) = any(${sql.param(ledgers)}::text[])`);
  for (const row of rows.rows) {
    const key = ownerKey(Number(row.source_id), row.ledger_key);
    const owner = owners.get(key) ?? { customerIds: new Set(), customerId: Number(row.customer_id), customer: row.name, mobile: row.mobile, bills: [] };
    owner.customerIds.add(Number(row.customer_id));
    owner.bills.push({ receiptId: Number(row.receipt_id), purchaseId: Number(row.purchase_id), amountPaise: Number(row.amount_paise), billNo: row.bill_no, date: row.purchase_date,
      brandId: row.brand_id === null ? null : Number(row.brand_id), archived: row.archived });
    owners.set(key, owner);
  }
  return owners;
}

/** The customers' own ledgers a journal touches, each once. */
export function settledLedgers(journal: { sourceId: number; entries: JournalLine[] }, owners: Map<string, LedgerOwner>, lookup: LenderLookup) {
  const matched = new Map<string, { ledger: string; owner: LedgerOwner }>();
  for (const e of journal.entries) {
    const owner = owners.get(ownerKey(journal.sourceId, e.ledger));
    if (owner && isCustomerLedger(e.ledger, lookup)) matched.set(ledgerMatchKey(e.ledger), { ledger: e.ledger, owner });
  }
  return [...matched.values()];
}

/**
 * The bill a journal settles: the only one on the ledger its amount pays in
 * full, or else the latest bill dated on or before it, or else the first.
 * A reversal has the same amount as the journal it reverses, below zero.
 */
export function settledBill(bills: LedgerBill[], date: string, settledPaise: number): LedgerBill | undefined {
  const live = bills.filter((b) => !b.archived);
  const totals = new Map<number, number>();
  for (const b of bills) totals.set(b.receiptId, (totals.get(b.receiptId) ?? 0) + b.amountPaise);
  const paid = live.filter((b) => settlesInFull(Math.abs(settledPaise), totals.get(b.receiptId)!));
  if (new Set(paid.map((b) => b.receiptId)).size === 1) return paid.sort((a, b) => b.purchaseId - a.purchaseId)[0];
  return live.filter((b) => b.date <= date).sort((a, b) => b.date.localeCompare(a.date) || b.purchaseId - a.purchaseId)[0]
    ?? live.sort((a, b) => a.date.localeCompare(b.date) || a.purchaseId - b.purchaseId)[0];
}

export async function journalFinanceReport(db: Db, f: ReportFilter) {
  const [journals, lenderRows, pending] = await Promise.all([
    db.select({ id: tallyJournals.id, sourceId: tallyJournals.sourceId, voucherNo: tallyJournals.voucherNo,
      date: tallyJournals.voucherDate, entries: tallyJournals.entries, ledgers: tallyJournals.ledgers,
    }).from(tallyJournals)
      .where(and(eq(tallyJournals.status, "saved"), between(tallyJournals.voucherDate, f.from, f.to)))
      .orderBy(desc(tallyJournals.voucherDate), desc(tallyJournals.id)),
    db.select({ id: lenders.id, name: lenders.name, aliases: lenders.aliases }).from(lenders).orderBy(lenders.id),
    db.select({sourceId:tallyReceipts.sourceId, date:tallyReceipts.saleDate, party:tallyReceipts.partyLedger,
      bill:tallyReceipts.billNo, issue:tallyReceipts.issue}).from(tallyReceipts)
      .where(and(eq(tallyReceipts.status,"review"),between(tallyReceipts.saleDate,f.from,f.to))),
  ]);
  const lookup = lenderLookup(lenderRows);
  const owners = await ledgerOwners(db, [...new Set(journals.flatMap((j) => j.ledgers))]);

  const candidates = new Map(journals.map(j => [j.id, heldBillForJournal(j, pending, lookup)]));
  const uses = new Map<typeof pending[number],number>();
  for (const bill of candidates.values()) if (bill) uses.set(bill,(uses.get(bill) ?? 0)+1);
  const needle = f.q.toLowerCase();
  const settlements: FinanceSettlement[] = [];
  const audit = new Map<string, {total:number; review: {date:string; voucher:string; reason:string}[]}>();
  for (const j of journals) {
    const providers = journalProviders(j.entries, lookup);
    for (const name of providers) {
      const row = audit.get(name) ?? {total:0, review:[]};
      row.total++;
      audit.set(name, row);
    }
    function review(reason:string) {
      for (const name of providers) audit.get(name)?.review.push({date:j.date,voucher:j.voucherNo,reason});
    }
    const matched = settledLedgers(j, owners, lookup);
    // Two customers settled at once can't be told apart.
    if (matched.length !== 1) {
      const held = candidates.get(j.id);
      if (!matched.length && held && uses.get(held) === 1) {
        review("Held bill " + held.bill + " · " + (held.issue || "Review in Tally"));
      } else review(matched.length ? "Multiple customer ledgers" : "No unique customer bill");
      continue;
    }
    const [{ ledger, owner }] = matched as [(typeof matched)[number]];
    if (owner.customerIds.size !== 1) { review("Shared customer ledger"); continue; }
    const split = splitJournal(j.entries, ledger, lookup);
    if (!split?.split) { review("Check payment split"); continue; }
    const bill = settledBill(owner.bills, j.date, split.settledPaise);
    if (!bill) { review("No active bill"); continue; }
    const lenderLines = split.lines.filter((l) => (l.kind === "finance" || l.kind === "unknown_finance") && l.amountPaise !== 0);
    if (!lenderLines.length) { review("Check lender lines"); continue; }

    if (f.brand === "unknown" ? bill.brandId !== null : f.brand !== null && bill.brandId !== f.brand) continue;
    if (needle && ![owner.customer, owner.mobile, j.voucherNo, bill.billNo].some((v) => v?.toLowerCase().includes(needle))) continue;

    const lines = lenderLines.map((l) => ({ lenderId: l.lenderId, amountPaise: l.amountPaise,
      name: l.lenderId !== null ? lookup.nameById.get(l.lenderId) ?? "Lender" : l.ledger }));
    settlements.push({
      journalId: j.id, date: j.date, voucherNo: j.voucherNo, customerId: owner.customerId, customer: owner.customer, mobile: owner.mobile,
      bill: { purchaseId: bill.purchaseId, billNo: bill.billNo }, lenders: lines,
      lenderPaise: lines.reduce((n, l) => n + l.amountPaise, 0),
      ...paidByMethod(sumSplits([split])),
    });
  }

  const groups = new Map<string, FinanceGroup>();
  for (const s of settlements) {
    s.lenders.forEach((l, i) => {
      const key = l.lenderId === null ? "unknown" : String(l.lenderId);
      const group = groups.get(key) ?? { lenderId: l.lenderId, lender: l.lenderId === null ? "Not in the lender list" : l.name, settlements: 0, lenderPaise: 0, ...emptyPayments };
      group.settlements++;
      group.lenderPaise += l.amountPaise;
      // The customer's part counts once, with the journal's first lender.
      if (i === 0) {
        group.cashPaise += s.cashPaise;
        group.upiPaise += s.upiPaise;
        group.pineLabsPaise += s.pineLabsPaise;
        group.paidPaise += s.paidPaise;
      }
      groups.set(key, group);
    });
  }
  const unknownLedgers = [...new Set(settlements.flatMap((s) => s.lenders.filter((l) => l.lenderId === null).map((l) => l.name)))];
  const shown = f.lender === null ? settlements : settlements.filter((s) => s.lenders.some((l) => l.lenderId === f.lender));
  const page = Math.min(f.journalPage, Math.max(1, Math.ceil(shown.length / PAGE_SIZE)));
  const window = { total: shown.length, page, pageSize: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE };
  return {
    comparison: settlements.map(s=>({mobile:s.mobile??"",bill:s.bill?.billNo??"",lenders:s.lenders.filter(l=>l.amountPaise>0).map(l=>l.name)})),
    bajajPhones: settlements.filter(s=>s.mobile && s.lenders.some(l=>providerIndex(l.name)===0 && l.amountPaise>0)).map(s=>s.mobile!),
    audit: [...audit].sort((a,b) => b[1].total - a[1].total),
    groups: [...groups.values()].sort((a, b) => b.lenderPaise - a.lenderPaise),
    settlements: shown.slice(window.offset, window.offset + PAGE_SIZE),
    window,
    unknownLedgers,
    lenderName: f.lender === null ? null : lookup.nameById.get(f.lender) ?? null,
  };
}
