/**
 * How a customer paid, from the Tally journal that settles their ledger
 * (docs/decisions.md, 2026-12-22). The shop bills a sale to the customer's own
 * ledger, then clears it with a journal: Dr Cash, Dr UPI Debtor, Dr BAJAJ
 * FINANCE LIMITED (DEBTOR), Cr the customer. The lender's line is the amount
 * financed; the rest is what the customer paid.
 *
 * Lines are read with the current lender list each time, so adding a ledger as
 * a lender's other name fixes past journals too.
 */
import { hasFinanceMarker, isPaymentLedger, ledgerKind } from "./import-values";
import { lenderKey, nameIndex, type ListEntryNames } from "./list-match";

export type JournalLine = { ledger: string; debit: boolean; amountPaise: number };

/**
 * finance: a lender in the list. cash, upi and pine_labs: named payment methods.
 * bank: other bank, card or wallet ledgers. discount: discount or round off.
 * unknown_finance: a possible lender missing from the list. other: anything else
 * the customer paid through, such as a card machine company's ledger.
 */
export type PaymentKind = "finance" | "cash" | "upi" | "pine_labs" | "bank" | "discount" | "unknown_finance" | "other";

export type LenderLookup = {
  names: Map<string, number>;
  aliases: Map<string, number>;
  bankLenders: Set<number>;
  nameById: Map<number, string>;
};

export function lenderLookup(rows: ListEntryNames[]): LenderLookup {
  return {
    names: nameIndex(rows.map((l) => ({ ...l, aliases: [] })), lenderKey),
    aliases: nameIndex(rows.map((l) => ({ ...l, name: "" })), lenderKey),
    bankLenders: new Set(rows.filter((l) => /\bbank\b/i.test(l.name)).map((l) => l.id)),
    nameById: new Map(rows.map((l) => [l.id, l.name])),
  };
}

/**
 * The lender a ledger names, by the import's rule (SPEC §3.8): another name, or
 * the name, except that a lender which is also a bank needs a finance word, so
 * the shop's own account there isn't read as finance.
 */
export function lenderForLedger(ledger: string, lookup: LenderLookup): number | null {
  const key = lenderKey(ledger);
  if (!key) return null;
  const byAlias = lookup.aliases.get(key);
  if (byAlias !== undefined) return byAlias;
  const byName = lookup.names.get(key);
  if (byName !== undefined && (!lookup.bankLenders.has(byName) || hasFinanceMarker(ledger))) return byName;
  return null;
}

export function paymentKind(ledger: string, lookup: LenderLookup): { kind: PaymentKind; lenderId: number | null } {
  const lenderId = lenderForLedger(ledger, lookup);
  if (lenderId !== null) return { kind: "finance", lenderId };
  const s = ledger.toLowerCase();
  if (/\bcash\b/.test(s)) return { kind: "cash", lenderId: null };
  if (/\bdiscount\b|\bround(?:ing)?[\s-]?off\b/.test(s)) return { kind: "discount", lenderId: null };
  // Payment ledgers can carry a debtor label. Pine Labs can also process UPI.
  if (/\bpine?[\s.-]*labs?\b/.test(s)) return { kind: "pine_labs", lenderId: null };
  if (/\bupi\b/.test(s)) return { kind: "upi", lenderId: null };
  if (isPaymentLedger(ledger)) return { kind: "bank", lenderId: null };
  if (ledgerKind(ledger) === "finance") return { kind: "unknown_finance", lenderId: null };
  return { kind: "other", lenderId: null };
}

/** Whether a sale's Party A/c can be a customer's own ledger, rather than Cash, a bank, a lender or a finance company. */
export function isCustomerLedger(ledger: string, lookup: LenderLookup): boolean {
  return ledger.trim() !== "" && paymentKind(ledger, lookup).kind === "other";
}

export type SplitLine = { ledger: string; kind: PaymentKind; lenderId: number | null; amountPaise: number };

/**
 * settledPaise: what the journal clears from the customer's ledger (negative
 * when it adds to it, such as a refund). split: false when other ledgers sit on
 * the customer's side, so the journal can't say which payment was theirs.
 */
export type JournalSplit = { settledPaise: number; split: boolean; lines: SplitLine[] };

export const ledgerMatchKey = (ledger: string) => ledger.trim().replace(/\s+/g, " ").toLowerCase();

export function splitJournal(entries: JournalLine[], customerLedger: string, lookup: LenderLookup): JournalSplit | null {
  const key = ledgerMatchKey(customerLedger);
  const own = entries.filter((e) => ledgerMatchKey(e.ledger) === key);
  const settledPaise = own.reduce((n, e) => n + (e.debit ? -e.amountPaise : e.amountPaise), 0);
  if (!own.length || settledPaise === 0) return null;
  const credited = settledPaise > 0;
  const rest = entries.filter((e) => !own.includes(e));
  const sameSide = rest.filter((e) => e.debit !== credited);
  if (sameSide.length) return { settledPaise, split: false, lines: [] };
  const sign = credited ? 1 : -1;
  const lines = rest.map((e) => ({ ledger: e.ledger, ...paymentKind(e.ledger, lookup), amountPaise: sign * e.amountPaise }));
  return { settledPaise, split: true, lines };
}

/** Why a journal can't be used, or null. */
export function journalIssue(entries: JournalLine[]): string | null {
  if (entries.length < 2 || entries.some((e) => !e.ledger || !Number.isSafeInteger(e.amountPaise))) {
    return "Check the journal's ledgers and amounts in Tally.";
  }
  const debits = entries.reduce((n, e) => n + (e.debit ? e.amountPaise : 0), 0);
  const credits = entries.reduce((n, e) => n + (e.debit ? 0 : e.amountPaise), 0);
  return debits === credits ? null : "Debits and credits don't match. Check the journal in Tally.";
}

export type SplitTotals = {
  financePaise: number;
  /** What the customer paid: cash, UPI, card and other ledgers. */
  paidPaise: number;
  discountPaise: number;
  /** Lines that look like a finance company missing from the lender list. */
  unknownFinancePaise: number;
  /** Journals that couldn't be split. */
  unsplitPaise: number;
  byLender: Array<{ lenderId: number; amountPaise: number }>;
  /** The paid ledgers, largest first: Cash, UPI Debtor, a card machine company. */
  paidBy: Array<{ ledger: string; kind: PaymentKind; amountPaise: number }>;
  unknownLedgers: string[];
};

export function sumSplits(splits: JournalSplit[]): SplitTotals {
  const totals: SplitTotals = {
    financePaise: 0, paidPaise: 0, discountPaise: 0, unknownFinancePaise: 0, unsplitPaise: 0,
    byLender: [], paidBy: [], unknownLedgers: [],
  };
  const lenders = new Map<number, number>();
  const paid = new Map<string, { ledger: string; kind: PaymentKind; amountPaise: number }>();
  const unknown = new Set<string>();
  for (const s of splits) {
    if (!s.split) {
      totals.unsplitPaise += s.settledPaise;
      continue;
    }
    for (const line of s.lines) {
      switch (line.kind) {
        case "finance":
          totals.financePaise += line.amountPaise;
          lenders.set(line.lenderId!, (lenders.get(line.lenderId!) ?? 0) + line.amountPaise);
          break;
        case "discount":
          totals.discountPaise += line.amountPaise;
          break;
        case "unknown_finance":
          totals.unknownFinancePaise += line.amountPaise;
          unknown.add(line.ledger);
          break;
        default: {
          totals.paidPaise += line.amountPaise;
          // One row per ledger, whatever its spelling in each journal.
          const k = ledgerMatchKey(line.ledger);
          const row = paid.get(k) ?? { ledger: line.ledger, kind: line.kind, amountPaise: 0 };
          row.amountPaise += line.amountPaise;
          paid.set(k, row);
        }
      }
    }
  }
  totals.byLender = [...lenders].map(([lenderId, amountPaise]) => ({ lenderId, amountPaise })).filter((l) => l.amountPaise !== 0);
  totals.paidBy = [...paid.values()].filter((p) => p.amountPaise !== 0).sort((a, b) => b.amountPaise - a.amountPaise);
  totals.unknownLedgers = [...unknown];
  return totals;
}

export type PaidByMethod = { cashPaise: number; upiPaise: number; pineLabsPaise: number; paidPaise: number };

/** What the customer paid, by named method. paidPaise also counts card, bank and other ledgers. */
export function paidByMethod({ paidBy, paidPaise }: Pick<SplitTotals, "paidBy" | "paidPaise">): PaidByMethod {
  const sum = (kind: PaymentKind) => paidBy.reduce((n, p) => n + (p.kind === kind ? p.amountPaise : 0), 0);
  return { cashPaise: sum("cash"), upiPaise: sum("upi"), pineLabsPaise: sum("pine_labs"), paidPaise };
}

/** Count a provider only once per journal, even with multiple instalment lines. */
export function journalProviders(entries: JournalLine[], lookup: LenderLookup) {
  const providers = new Set<string>();
  for (const line of entries) {
    if (!line.amountPaise) continue;
    const payment = paymentKind(line.ledger, lookup);
    if (payment.lenderId !== null) {
      const name=lookup.nameById.get(payment.lenderId) ?? line.ledger;
      providers.add(/\bchola(?:mandalam)?\b/i.test(name) && /\bsamsung\b/i.test(line.ledger) ? "Samsung Chola" : name);
    } else if (payment.kind === "unknown_finance") {
      providers.add("Unmapped · " + line.ledger);
    }
  }
  return providers;
}

// A diagnostic link only. Never promote an unverified bill into sales totals.
export type ReviewBill = {sourceId:number; date:string; party:string|null; bill:string; issue:string|null};
export function heldBillForJournal(
  journal: {sourceId:number; date:string; entries:JournalLine[]},
  receipts: ReviewBill[], lookup:LenderLookup,
) {
  const credits = journal.entries.filter(e => !e.debit && e.amountPaise > 0);
  const credit = credits[0];
  if (!credit || credits.length !== 1 || !isCustomerLedger(credit.ledger, lookup)) return;
  const matches = receipts.filter(r => r.sourceId === journal.sourceId && r.date === journal.date &&
    r.party && ledgerMatchKey(r.party) === ledgerMatchKey(credit.ledger));
  if (matches.length === 1) return matches[0];
}
