/**
 * EMI rules from SPEC §3.3.
 *
 * - Instalment n is due on the first EMI date plus n − 1 months, on the same day
 *   of the month, or the month's last day when that day doesn't exist.
 * - Instalments paid = amount paid ÷ EMI amount, rounded down.
 * - The next due date is the due date of the next unpaid instalment.
 * - Balance = EMI amount × number of EMIs − amount paid.
 * - A plan closes automatically when the balance reaches zero.
 */
import { addMonthsClamped, type PlainDate } from "./dates";

export type EmiTerms = {
  emiAmountPaise: number;
  tenureMonths: number;
  firstDueDate: PlainDate;
  paidAmountPaise: number;
};

export function instalmentDueDate(firstDueDate: PlainDate, n: number): PlainDate {
  if (!Number.isInteger(n) || n < 1) throw new Error(`Instalment number must be 1 or more, got ${n}`);
  return addMonthsClamped(firstDueDate, n - 1);
}

export function totalPayablePaise(t: Pick<EmiTerms, "emiAmountPaise" | "tenureMonths">): number {
  return t.emiAmountPaise * t.tenureMonths;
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

/** Due date of the next unpaid instalment, or null when all are paid. */
export function nextDueDate(t: EmiTerms): PlainDate | null {
  const paid = instalmentsPaid(t);
  return paid >= t.tenureMonths ? null : instalmentDueDate(t.firstDueDate, paid + 1);
}

/** The number of the next unpaid instalment, or null when all are paid. */
export function nextInstalmentNo(t: EmiTerms): number | null {
  const paid = instalmentsPaid(t);
  return paid >= t.tenureMonths ? null : paid + 1;
}

export type InstalmentState = "paid" | "overdue" | "due_today" | "upcoming";

export type ScheduleRow = {
  n: number;
  dueDate: PlainDate;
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
    const dueDate = instalmentDueDate(t.firstDueDate, n);
    let state: InstalmentState;
    if (n <= paid) state = "paid";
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
  if (t.paidAmountPaise < 0) problems.push("Amount paid can't be negative.");
  if (problems.length === 0 && t.paidAmountPaise > totalPayablePaise(t))
    problems.push("Amount paid can't be more than EMI amount × number of EMIs.");
  return problems;
}

/** Values to store on the plan whenever the paid amount or terms change. */
export function derivePlanState(t: EmiTerms): {
  nextDueDate: PlainDate | null;
  fullyPaid: boolean;
} {
  return { nextDueDate: nextDueDate(t), fullyPaid: isFullyPaid(t) };
}
