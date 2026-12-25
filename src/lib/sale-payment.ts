/**
 * How one bill was paid, for the Sales report (docs/decisions.md, 2026-12-25).
 *
 * A bill made out to Cash, UPI, Pine Labs or a bank was paid in full that way.
 * A bill made out to the customer's own ledger is read from the journals that
 * settle it. Journals name the ledger, not the bill, so the amounts are shown
 * only when they fit this bill. A bill made out to a lender doesn't say how
 * much of it was the down payment, so it has no amounts.
 */
import { paidByMethod, paymentKind, sumSplits, type JournalSplit, type LenderLookup } from "./payment-split";

export type SalePayment =
  /** The amounts, discount and unsettled part add up to the bill (within a rupee). */
  | {
      status: "split";
      financePaise: number;
      cashPaise: number;
      upiPaise: number;
      pineLabsPaise: number;
      /** Card, bank and any other ledger. */
      otherPaise: number;
      discountPaise: number;
      unsettledPaise: number;
      lenders: string[];
    }
  /** waiting: no journal matches the bill. unclear: journals don't fit it. recorded: only the sale's own payment type is known. */
  | { status: "waiting" | "unclear" | "recorded" };

export type PaidBill = {
  partyLedger: string | null;
  totalPaise: number;
  /** No other bill in the app uses this ledger. */
  onlyBill: boolean;
  /** Another customer's bills use this ledger too. */
  shared: boolean;
  /** The journals matched to this bill. */
  splits: JournalSplit[];
};

/** Bills are rounded to a rupee. */
const TOLERANCE_PAISE = 100;

const NOTHING_PAID = {
  status: "split" as const, financePaise: 0, cashPaise: 0, upiPaise: 0, pineLabsPaise: 0, otherPaise: 0,
  discountPaise: 0, unsettledPaise: 0, lenders: [],
};

export function salePayment(bill: PaidBill, lookup: LenderLookup): SalePayment {
  if (!bill.partyLedger?.trim()) return { status: "recorded" };
  switch (paymentKind(bill.partyLedger, lookup).kind) {
    case "cash":
      return { ...NOTHING_PAID, cashPaise: bill.totalPaise };
    case "upi":
      return { ...NOTHING_PAID, upiPaise: bill.totalPaise };
    case "pine_labs":
      return { ...NOTHING_PAID, pineLabsPaise: bill.totalPaise };
    case "bank":
      return { ...NOTHING_PAID, otherPaise: bill.totalPaise };
    case "other":
      break; // the customer's own ledger
    default:
      return { status: "recorded" };
  }

  if (bill.shared || bill.splits.some((s) => !s.split)) return { status: "unclear" };
  const settledPaise = bill.splits.reduce((n, s) => n + s.settledPaise, 0);
  // No journal, or one that was reversed.
  if (settledPaise === 0) return { status: "waiting" };
  const unsettledPaise = bill.totalPaise - settledPaise;
  // More than the bill: the journals settle something else too, such as a bill from before the sync.
  if (unsettledPaise < -TOLERANCE_PAISE) return { status: "unclear" };
  // With several bills, a part payment could be for any of them.
  if (!bill.onlyBill && unsettledPaise > TOLERANCE_PAISE) return { status: "unclear" };

  const totals = sumSplits(bill.splits);
  const { paidPaise, ...paid } = paidByMethod(totals);
  return {
    status: "split",
    financePaise: totals.financePaise + totals.unknownFinancePaise,
    ...paid,
    otherPaise: paidPaise - paid.cashPaise - paid.upiPaise - paid.pineLabsPaise,
    discountPaise: totals.discountPaise,
    unsettledPaise: unsettledPaise > TOLERANCE_PAISE ? unsettledPaise : 0,
    lenders: [
      ...totals.byLender.map((l) => lookup.nameById.get(l.lenderId) ?? "Lender"),
      ...(totals.unknownFinancePaise ? totals.unknownLedgers : []),
    ],
  };
}

/** "Finance · Bajaj Finance", "Cash + UPI", or why it isn't known. A sale recorded as finance stays finance. */
export function paymentTypeLabel(recorded: { payment: "cash" | "finance"; lender: string | null }, payment: SalePayment): string {
  const split = payment.status === "split" ? payment : null;
  if (recorded.payment === "finance" || (split && split.financePaise !== 0)) {
    const lenders = split?.lenders.length ? split.lenders : recorded.lender ? [recorded.lender] : [];
    return ["Finance", lenders.join(", ")].filter(Boolean).join(" · ");
  }
  if (split) {
    const methods = [
      split.cashPaise && "Cash", split.upiPaise && "UPI", split.pineLabsPaise && "Pine Labs", split.otherPaise && "Other",
    ].filter(Boolean);
    if (methods.length) return methods.join(" + ");
  }
  if (payment.status === "waiting") return "No payment journal found";
  if (payment.status === "unclear") return "Unclear in Tally";
  return "Cash, UPI or card";
}

/** What the finance, cash, UPI and Pine Labs amounts leave out, so a sale's figures add up. */
export function paymentNotes(payment: SalePayment): Array<{ label: string; amountPaise: number }> {
  if (payment.status !== "split") return [];
  return [
    { label: "Card, bank or other", amountPaise: payment.otherPaise },
    { label: "Discount", amountPaise: payment.discountPaise },
    { label: "Not settled yet", amountPaise: payment.unsettledPaise },
  ].filter((note) => note.amountPaise !== 0);
}

/** Every part of the bill that has an amount, for the sale's own page. */
export function paymentAmounts(payment: SalePayment): Array<{ label: string; amountPaise: number }> {
  if (payment.status !== "split") return [];
  return [
    { label: "Finance", amountPaise: payment.financePaise },
    { label: "Cash", amountPaise: payment.cashPaise },
    { label: "UPI", amountPaise: payment.upiPaise },
    { label: "Pine Labs", amountPaise: payment.pineLabsPaise },
  ].filter((row) => row.amountPaise !== 0).concat(paymentNotes(payment));
}
