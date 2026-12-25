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
  /** The amounts, discount and unsettled part add up to the bill plus the extra (within a rupee). */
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
      /** Settled above the bill. Most finance sales have some, such as a lender's charge. */
      extraPaise: number;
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

/**
 * How far above its bill a settlement can go and still be for that bill. On the
 * live data of December 2026 the extra was up to 3.6%, mostly on finance sales.
 */
const MAX_EXTRA_SHARE = 0.05;
const maxExtraPaise = (totalPaise: number) => Math.max(TOLERANCE_PAISE, Math.floor(totalPaise * MAX_EXTRA_SHARE));

/** Whether an amount settles a bill in full, allowing for rounding and a small extra. */
export function settlesInFull(settledPaise: number, totalPaise: number): boolean {
  const extra = settledPaise - totalPaise;
  return extra >= -TOLERANCE_PAISE && extra <= maxExtraPaise(totalPaise);
}

const NOTHING_PAID = {
  status: "split" as const, financePaise: 0, cashPaise: 0, upiPaise: 0, pineLabsPaise: 0, otherPaise: 0,
  discountPaise: 0, unsettledPaise: 0, extraPaise: 0, lenders: [],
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
  const extraPaise = settledPaise - bill.totalPaise;
  // Well over the bill: the journals settle something else too, such as a bill from before the sync.
  if (extraPaise > maxExtraPaise(bill.totalPaise)) return { status: "unclear" };
  // With several bills, a part payment could be for any of them.
  if (!bill.onlyBill && extraPaise < -TOLERANCE_PAISE) return { status: "unclear" };

  const totals = sumSplits(bill.splits);
  const { paidPaise, ...paid } = paidByMethod(totals);
  return {
    status: "split",
    financePaise: totals.financePaise + totals.unknownFinancePaise,
    ...paid,
    otherPaise: paidPaise - paid.cashPaise - paid.upiPaise - paid.pineLabsPaise,
    discountPaise: totals.discountPaise,
    unsettledPaise: extraPaise < -TOLERANCE_PAISE ? -extraPaise : 0,
    extraPaise: extraPaise > TOLERANCE_PAISE ? extraPaise : 0,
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
    { label: "Over the bill by", amountPaise: payment.extraPaise },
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
