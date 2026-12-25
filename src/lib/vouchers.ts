/**
 * Voucher rules (SPEC §3.5). These checks run inside the database transaction
 * that holds the row lock, so two people can't use the same voucher at once.
 */
import { addMonthsClamped, formatPlainDate, type PlainDate } from "./dates";
import { formatPaise } from "./money";
import { findSlab, type Slab } from "./slabs";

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

/** Paise can go missing when a bill's total is shared between its items, so prices are compared to the nearest rupee. */
const PRICE_TOLERANCE_PAISE = 100;

/**
 * What a card takes off the next phone. The price before the reward decides
 * it, not the bill: ₹40,999 earns ₹1,000, but a bill of ₹39,999 with that
 * already taken off would earn only ₹750. A voucher that got its amount when
 * it was issued (before 25 December 2026) keeps it.
 */
export function redeemReward(
  fixedPaise: number | null,
  pricePaise: number | null,
  slabs: Slab[],
): { rewardPaise: number; problem?: undefined } | { rewardPaise?: undefined; problem: string } {
  if (fixedPaise !== null) return { rewardPaise: fixedPaise };
  if (pricePaise === null) return { problem: "Enter the phone's price before the reward." };
  const slab = findSlab(slabs, pricePaise);
  return slab ? { rewardPaise: slab.rewardPaise } : { problem: `No reward slab covers ${formatPaise(pricePaise)}, so this card takes nothing off it.` };
}

/**
 * Why the typed price can't be right for this bill, or null. The bill is made
 * either before the reward comes off or after it, so the price is between the
 * bill's amount and that amount plus the reward.
 */
export function redeemPriceProblem(pricePaise: number, rewardPaise: number, billAmountPaise: number): string | null {
  if (pricePaise < billAmountPaise - PRICE_TOLERANCE_PAISE)
    return `This bill is for ${formatPaise(billAmountPaise)}, more than the price you entered. Check the price.`;
  if (pricePaise > billAmountPaise + rewardPaise + PRICE_TOLERANCE_PAISE)
    return `This bill is for ${formatPaise(billAmountPaise)}, so the price before a ${formatPaise(rewardPaise)} reward can't be more than ${formatPaise(billAmountPaise + rewardPaise)}. Check the price.`;
  return null;
}

/** Whether the bill's amount already has the reward taken off; null when the price doesn't settle it. */
export function rewardAlreadyOff(pricePaise: number | null, rewardPaise: number, billAmountPaise: number): boolean | null {
  if (pricePaise === null) return null;
  const off = pricePaise - billAmountPaise;
  if (Math.abs(off - rewardPaise) <= PRICE_TOLERANCE_PAISE) return true;
  return Math.abs(off) <= PRICE_TOLERANCE_PAISE ? false : null;
}

export type IssueCheckPurchase = {
  paymentType: "cash" | "finance";
  archived: boolean;
};

/** Why a VIP card can't be issued for this purchase, or null. Any amount earns one. */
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
