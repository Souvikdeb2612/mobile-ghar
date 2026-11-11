/**
 * EMI rules from SPEC §3.3.
 *
 * - The number of EMIs is the total, including any paid in advance at the
 *   purchase. Advance EMIs are instalments 1 to A and count as paid.
 * - The first EMI date is the first one due after the purchase, which is
 *   instalment A + 1. Instalment n is due on the first EMI date plus
 *   n − A − 1 months, on the same day of the month, or the month's last day
 *   when that day doesn't exist. Without advance EMIs (A = 0), instalment n is
 *   due on the first EMI date plus n − 1 months.
 * - Instalments paid = amount paid ÷ EMI amount, rounded down. The amount paid
 *   includes the advance EMIs, so it is never less than EMI amount × A.
 * - The next due date is the due date of the next unpaid instalment.
 * - Balance = EMI amount × number of EMIs − amount paid.
 * - A plan closes automatically when the balance reaches zero.
 */
import { addMonthsClamped, type PlainDate } from "./dates";

export type EmiTerms = {
  emiAmountPaise: number;
  /** All the EMIs, including any paid in advance. */
  tenureMonths: number;
  /** EMIs paid in advance at the purchase: instalments 1 to this number. */
  advanceEmis: number;
  /** The first EMI due after the purchase (after any advance EMIs). */
  firstDueDate: PlainDate;
  /** Includes the EMIs paid in advance. */
  paidAmountPaise: number;
};

/** The k-th EMI due after the purchase: the first EMI date plus k − 1 months. */
export function instalmentDueDate(firstDueDate: PlainDate, k: number): PlainDate {
  if (!Number.isInteger(k) || k < 1) throw new Error(`Instalment number must be 1 or more, got ${k}`);
  return addMonthsClamped(firstDueDate, k - 1);
}

/** Due date of instalment n, or null for one paid in advance at the purchase. */
export function dueDateOf(t: Pick<EmiTerms, "firstDueDate" | "advanceEmis">, n: number): PlainDate | null {
  return n <= t.advanceEmis ? null : instalmentDueDate(t.firstDueDate, n - t.advanceEmis);
}

export function totalPayablePaise(t: Pick<EmiTerms, "emiAmountPaise" | "tenureMonths">): number {
  return t.emiAmountPaise * t.tenureMonths;
}

/** What the advance EMIs came to: the least the amount paid can be. */
export function advancePaidPaise(t: Pick<EmiTerms, "emiAmountPaise" | "advanceEmis">): number {
  return t.emiAmountPaise * t.advanceEmis;
}

export function instalmentsPaid(t: EmiTerms): number {
  if (t.emiAmountPaise <= 0) return 0;
  return Math.min(t.tenureMonths, Math.floor(t.paidAmountPaise / t.emiAmountPaise));
}

export function balancePaise(t: EmiTerms): number {
  return Math.max(0, totalPayablePaise(t) - t.paidAmountPaise);
}

export function isFullyPaid(t: EmiTerms): boolean {
  return balancePaise(t) === 0;
}

/** The number of the next unpaid instalment, or null when all are paid. Advance EMIs are always paid. */
export function nextInstalmentNo(t: EmiTerms): number | null {
  const paid = Math.max(instalmentsPaid(t), t.advanceEmis);
  return paid >= t.tenureMonths ? null : paid + 1;
}

/** Due date of the next unpaid instalment, or null when all are paid. */
export function nextDueDate(t: EmiTerms): PlainDate | null {
  const n = nextInstalmentNo(t);
  return n === null ? null : dueDateOf(t, n);
}

export type InstalmentState = "advance" | "paid" | "overdue" | "due_today" | "upcoming";

export type ScheduleRow = {
  n: number;
  /** Null for an EMI paid in advance at the purchase. */
  dueDate: PlainDate | null;
  amountPaise: number;
  state: InstalmentState;
  /** Paid towards this instalment when it is part-paid. */
  partPaidPaise: number;
};

export function emiSchedule(t: EmiTerms, today: PlainDate): ScheduleRow[] {
  const paid = instalmentsPaid(t);
  const remainder = t.paidAmountPaise - paid * t.emiAmountPaise;
  const rows: ScheduleRow[] = [];
  for (let n = 1; n <= t.tenureMonths; n++) {
    const dueDate = dueDateOf(t, n);
    let state: InstalmentState;
    if (dueDate === null) state = "advance";
    else if (n <= paid) state = "paid";
    else if (dueDate < today) state = "overdue";
    else if (dueDate === today) state = "due_today";
    else state = "upcoming";
    rows.push({
      n,
      dueDate,
      amountPaise: t.emiAmountPaise,
      state,
      partPaidPaise: n === paid + 1 && remainder > 0 ? remainder : 0,
    });
  }
  return rows;
}

/** Problems with EMI terms as entered, in plain English. Empty when valid. */
export function emiTermsProblems(t: EmiTerms): string[] {
  const problems: string[] = [];
  if (!Number.isInteger(t.emiAmountPaise) || t.emiAmountPaise <= 0) problems.push("EMI amount must be more than zero.");
  if (!Number.isInteger(t.tenureMonths) || t.tenureMonths < 1 || t.tenureMonths > 120)
    problems.push("Number of EMIs must be between 1 and 120.");
  if (!Number.isInteger(t.advanceEmis) || t.advanceEmis < 0) problems.push("EMIs paid in advance must be 0 or more.");
  else if (problems.length === 0 && t.advanceEmis >= t.tenureMonths)
    problems.push("EMIs paid in advance must be fewer than the number of EMIs, which includes them.");
  if (t.paidAmountPaise < 0) problems.push("Amount paid can't be negative.");
  if (problems.length === 0 && t.paidAmountPaise > totalPayablePaise(t))
    problems.push("Amount paid can't be more than EMI amount × number of EMIs.");
  if (problems.length === 0 && t.paidAmountPaise < advancePaidPaise(t))
    problems.push("Amount paid must include the EMIs paid in advance (EMI amount × EMIs paid in advance).");
  return problems;
}

/**
 * The amount paid after the terms change when no new amount is given: the
 * advance EMIs are worked out again for the new terms, and what was paid
 * beyond the old ones is kept, up to the plan's total. So raising the advance
 * EMIs from 0 to 2 after one EMI was recorded gives 3 EMIs paid, and the next
 * due date stays the same.
 */
export function carriedPaidPaise(
  before: Pick<EmiTerms, "emiAmountPaise" | "advanceEmis" | "paidAmountPaise">,
  after: Pick<EmiTerms, "emiAmountPaise" | "advanceEmis" | "tenureMonths">,
): number {
  const beyondAdvance = Math.max(0, before.paidAmountPaise - advancePaidPaise(before));
  return Math.min(totalPayablePaise(after), advancePaidPaise(after) + beyondAdvance);
}

/** Values to store on the plan whenever the paid amount or terms change. */
export function derivePlanState(t: EmiTerms): {
  nextDueDate: PlainDate | null;
  fullyPaid: boolean;
} {
  return { nextDueDate: nextDueDate(t), fullyPaid: isFullyPaid(t) };
}
