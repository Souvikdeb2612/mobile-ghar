/**
 * Voucher rules (SPEC §3.5). These checks run inside the database transaction
 * that holds the row lock, so two people can't use the same voucher at once.
 */
import { addMonthsClamped, formatPlainDate, type PlainDate } from "./dates";

export type VoucherStatus = "active" | "redeemed" | "expired" | "cancelled";
export type RedeemOn = "any" | "phone";

/** Valid through this IST date, inclusive. */
export function voucherExpiryDate(issuedOn: PlainDate, validityMonths: number): PlainDate {
  return addMonthsClamped(issuedOn, validityMonths);
}

/** Active vouchers past their last valid day count as expired even before the nightly job runs. */
export function effectiveVoucherStatus(
  v: { status: VoucherStatus; expiresOn: PlainDate },
  today: PlainDate,
): VoucherStatus {
  return v.status === "active" && today > v.expiresOn ? "expired" : v.status;
}

export type RedeemCheckVoucher = {
  status: VoucherStatus;
  expiresOn: PlainDate;
  issuedOn: PlainDate;
  issuePurchaseId: number;
  issueBillNo: string;
};

export type RedeemCheckPurchase = {
  id: number;
  billNo: string;
  purchaseDate: PlainDate;
  isPhone: boolean;
  archived: boolean;
};

/** Why this voucher can't be used on this purchase, or null if it can. */
export function redeemProblem(
  v: RedeemCheckVoucher,
  p: RedeemCheckPurchase,
  today: PlainDate,
  redeemOn: RedeemOn,
): string | null {
  const status = effectiveVoucherStatus(v, today);
  if (status === "redeemed") return "This voucher has already been used.";
  if (status === "cancelled") return "This voucher was cancelled.";
  if (status === "expired") return `This voucher expired after ${formatPlainDate(v.expiresOn)}.`;
  if (p.archived) return "That purchase is archived.";
  if (p.id === v.issuePurchaseId || p.billNo === v.issueBillNo)
    return "A voucher can't be used on the bill that earned it.";
  if (p.purchaseDate < v.issuedOn) return "Use the voucher on a purchase made on or after the day it was issued.";
  if (redeemOn === "phone" && !p.isPhone) return "Vouchers can only be used on a phone purchase.";
  return null;
}

export type IssueCheckPurchase = {
  amountPaise: number;
  paymentType: "cash" | "finance";
  archived: boolean;
};

/** Why a voucher can't be issued for this purchase (before slab lookup), or null. */
export function issueProblem(
  p: IssueCheckPurchase,
  opts: { financePurchasesEarn: boolean; billAlreadyHasVoucher: boolean },
): string | null {
  if (p.archived) return "This purchase is archived.";
  if (opts.billAlreadyHasVoucher) return "This bill already has a voucher. Only one voucher is issued per bill.";
  if (p.paymentType === "finance" && !opts.financePurchasesEarn)
    return "Finance purchases don't earn vouchers (see Settings → Rewards).";
  return null;
}
