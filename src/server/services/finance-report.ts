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
import { isCustomerLedger, ledgerMatchKey, lenderLookup, splitJournal, sumSplits, type JournalSplit } from "@/lib/payment-split";
import type { Db } from "../db";
import { lenders, tallyJournals } from "../db/schema";
import type { ReportFilter } from "./reports";

const PAGE_SIZE = 20;

export type FinancePayments = {
  cashPaise: number;
  upiPaise: number;
  pineLabsPaise: number;
  paidPaise: number;
};

const emptyPayments: FinancePayments = { cashPaise: 0, upiPaise: 0, pineLabsPaise: 0, paidPaise: 0 };

function settlementPayments(split: JournalSplit): FinancePayments {
  const { paidBy, paidPaise } = sumSplits([split]);
  const amounts = { ...emptyPayments, paidPaise };
  for (const { kind, amountPaise } of paidBy) {
    if (kind === "cash") amounts.cashPaise += amountPaise;
    if (kind === "upi") amounts.upiPaise += amountPaise;
    if (kind === "pine_labs") amounts.pineLabsPaise += amountPaise;
  }
  return amounts;
}

export type FinanceSettlement = FinancePayments & {
  journalId: number;
  date: string;
  voucherNo: string;
  customerId: number;
  customer: string;
  mobile: string;
  bill: { purchaseId: number; billNo: string } | null;
  /** Lender lines; lenderId is null for a finance company missing from the lender list. */
  lenders: Array<{ lenderId: number | null; name: string; amountPaise: number }>;
  lenderPaise: number;
};

export type FinanceGroup = FinancePayments & { lenderId: number | null; lender: string; settlements: number; lenderPaise: number };

type LedgerBill = { purchaseId: number; billNo: string; date: string; brandId: number | null; archived: boolean };
type LedgerOwner = { customerIds: Set<number>; customerId: number; customer: string; mobile: string; bills: LedgerBill[] };

export async function journalFinanceReport(db: Db, f: ReportFilter) {
  const [journals, lenderRows] = await Promise.all([
    db.select({ id: tallyJournals.id, sourceId: tallyJournals.sourceId, voucherNo: tallyJournals.voucherNo,
      date: tallyJournals.voucherDate, entries: tallyJournals.entries, ledgers: tallyJournals.ledgers,
    }).from(tallyJournals)
      .where(and(eq(tallyJournals.status, "saved"), between(tallyJournals.voucherDate, f.from, f.to)))
      .orderBy(desc(tallyJournals.voucherDate), desc(tallyJournals.id)),
    db.select({ id: lenders.id, name: lenders.name, aliases: lenders.aliases }).from(lenders).orderBy(lenders.id),
  ]);
  const lookup = lenderLookup(lenderRows);
  const keys = [...new Set(journals.flatMap((j) => j.ledgers))];
  const owners = new Map<string, LedgerOwner>();
  if (keys.length) {
    const rows = await db.execute<{
      source_id: number; ledger_key: string; purchase_id: number; bill_no: string; purchase_date: string;
      brand_id: number | null; customer_id: number; name: string; mobile: string; archived: boolean;
    }>(sql`
      select r.source_id, lower(regexp_replace(btrim(r.party_ledger), '\\s+', ' ', 'g')) as ledger_key,
        p.id as purchase_id, p.bill_no, p.purchase_date::text as purchase_date, p.brand_id, p.customer_id,
        c.name, c.mobile, (p.archived_at is not null or c.archived_at is not null) as archived
      from tally_receipts r
      cross join lateral jsonb_array_elements(r.links) link
      join purchases p on p.id = (link->>'id')::int
      join customers c on c.id = p.customer_id
      where r.status = 'saved' and r.party_ledger is not null
        and lower(regexp_replace(btrim(r.party_ledger), '\\s+', ' ', 'g')) in (${sql.join(keys.map((k) => sql`${k}`), sql`, `)})`);
    for (const row of rows.rows) {
      const key = row.source_id + "\u0000" + row.ledger_key;
      const owner = owners.get(key) ?? { customerIds: new Set(), customerId: Number(row.customer_id), customer: row.name, mobile: row.mobile, bills: [] };
      owner.customerIds.add(Number(row.customer_id));
      owner.bills.push({ purchaseId: Number(row.purchase_id), billNo: row.bill_no, date: row.purchase_date,
        brandId: row.brand_id === null ? null : Number(row.brand_id), archived: row.archived });
      owners.set(key, owner);
    }
  }

  const needle = f.q.toLowerCase();
  const settlements: FinanceSettlement[] = [];
  for (const j of journals) {
    const matched = new Map<string, { ledger: string; owner: LedgerOwner }>();
    for (const e of j.entries) {
      const owner = owners.get(j.sourceId + "\u0000" + ledgerMatchKey(e.ledger));
      if (owner && isCustomerLedger(e.ledger, lookup)) matched.set(ledgerMatchKey(e.ledger), { ledger: e.ledger, owner });
    }
    // Two customers settled at once can't be told apart.
    if (matched.size !== 1) continue;
    const [{ ledger, owner }] = [...matched.values()];
    if (owner.customerIds.size !== 1) continue;
    const live = owner.bills.filter((b) => !b.archived);
    if (!live.length) continue;
    const split = splitJournal(j.entries, ledger, lookup);
    if (!split?.split) continue;
    const lenderLines = split.lines.filter((l) => (l.kind === "finance" || l.kind === "unknown_finance") && l.amountPaise !== 0);
    if (!lenderLines.length) continue;

    const bill = [...live].filter((b) => b.date <= j.date).sort((a, b) => b.date.localeCompare(a.date) || b.purchaseId - a.purchaseId)[0]
      ?? [...live].sort((a, b) => a.date.localeCompare(b.date) || a.purchaseId - b.purchaseId)[0]!;
    if (f.brand === "unknown" ? bill.brandId !== null : f.brand !== null && bill.brandId !== f.brand) continue;
    if (needle && ![owner.customer, owner.mobile, j.voucherNo, bill.billNo].some((v) => v.toLowerCase().includes(needle))) continue;

    const lines = lenderLines.map((l) => ({ lenderId: l.lenderId, amountPaise: l.amountPaise,
      name: l.lenderId !== null ? lookup.nameById.get(l.lenderId) ?? "Lender" : l.ledger }));
    settlements.push({
      journalId: j.id, date: j.date, voucherNo: j.voucherNo, customerId: owner.customerId, customer: owner.customer, mobile: owner.mobile,
      bill: { purchaseId: bill.purchaseId, billNo: bill.billNo }, lenders: lines,
      lenderPaise: lines.reduce((n, l) => n + l.amountPaise, 0),
      ...settlementPayments(split),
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
    groups: [...groups.values()].sort((a, b) => b.lenderPaise - a.lenderPaise),
    settlements: shown.slice(window.offset, window.offset + PAGE_SIZE),
    window,
    unknownLedgers,
    lenderName: f.lender === null ? null : lookup.nameById.get(f.lender) ?? null,
  };
}
