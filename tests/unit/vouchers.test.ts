import { describe, expect, it } from "vitest";
import { effectiveVoucherStatus, issueProblem, redeemProblem, voucherExpiryDate } from "@/lib/vouchers";

const voucher = {
  status: "active" as const,
  expiresOn: "2027-05-06",
  issuedOn: "2026-11-06",
  issuePurchaseId: 10,
  issueBillNo: "MG/26-27/00010",
};
const purchase = { id: 20, billNo: "MG/26-27/00020", purchaseDate: "2026-12-01", isPhone: false, archived: false };

describe("voucher rules (SPEC §3.5)", () => {
  it("is valid for the set number of months", () => {
    expect(voucherExpiryDate("2026-11-06", 6)).toBe("2027-05-06");
    expect(voucherExpiryDate("2026-08-31", 6)).toBe("2027-02-28");
  });

  it("redeems on a new purchase", () => {
    expect(redeemProblem(voucher, purchase, "2026-12-01", "any")).toBeNull();
  });

  it("can be used once", () => {
    expect(redeemProblem({ ...voucher, status: "redeemed" }, purchase, "2026-12-01", "any")).toMatch(/already been used/);
  });

  it("blocks cancelled and expired vouchers", () => {
    expect(redeemProblem({ ...voucher, status: "cancelled" }, purchase, "2026-12-01", "any")).toMatch(/cancelled/);
    expect(redeemProblem(voucher, purchase, "2027-05-07", "any")).toMatch(/expired/);
    expect(redeemProblem(voucher, purchase, "2027-05-06", "any")).toBeNull();
  });

  it("never on the bill that earned it", () => {
    expect(redeemProblem(voucher, { ...purchase, id: 10 }, "2026-12-01", "any")).toMatch(/bill that earned it/);
    expect(redeemProblem(voucher, { ...purchase, billNo: voucher.issueBillNo }, "2026-12-01", "any")).toMatch(/bill that earned it/);
  });

  it("only on purchases made after it was issued", () => {
    expect(redeemProblem(voucher, { ...purchase, purchaseDate: "2026-11-05" }, "2026-12-01", "any")).toMatch(/on or after/);
  });

  it("can be limited to phone purchases (SPEC §9 Q4)", () => {
    expect(redeemProblem(voucher, purchase, "2026-12-01", "phone")).toMatch(/phone purchase/);
    expect(redeemProblem(voucher, { ...purchase, isPhone: true }, "2026-12-01", "phone")).toBeNull();
  });

  it("treats past-date active vouchers as expired", () => {
    expect(effectiveVoucherStatus({ status: "active", expiresOn: "2026-11-05" }, "2026-11-06")).toBe("expired");
    expect(effectiveVoucherStatus({ status: "active", expiresOn: "2026-11-06" }, "2026-11-06")).toBe("active");
  });

  it("issues one voucher per bill, and finance purchases follow the setting", () => {
    const p = { amountPaise: 15_000_00, paymentType: "finance" as const, archived: false };
    expect(issueProblem(p, { financePurchasesEarn: true, billAlreadyHasVoucher: false })).toBeNull();
    expect(issueProblem(p, { financePurchasesEarn: false, billAlreadyHasVoucher: false })).toMatch(/Finance/);
    expect(issueProblem(p, { financePurchasesEarn: true, billAlreadyHasVoucher: true })).toMatch(/one voucher/);
  });
});
