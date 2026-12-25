import { describe, expect, it } from "vitest";
import { DEFAULT_SLABS, describeRewards } from "@/lib/slabs";
import {
  effectiveVoucherStatus,
  issueProblem,
  redeemPriceProblem,
  redeemProblem,
  redeemReward,
  rewardAlreadyOff,
  voucherExpiryDate,
} from "@/lib/vouchers";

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

  it("issues one card per bill, and finance purchases follow the setting", () => {
    const p = { paymentType: "finance" as const, archived: false };
    expect(issueProblem(p, { financePurchasesEarn: true, billAlreadyHasVoucher: false })).toBeNull();
    expect(issueProblem(p, { financePurchasesEarn: false, billAlreadyHasVoucher: false })).toMatch(/Finance/);
    expect(issueProblem(p, { financePurchasesEarn: true, billAlreadyHasVoucher: true })).toMatch(/one voucher/);
  });
});

describe("the reward comes from the next phone's price", () => {
  const reward = (rupees: number) => redeemReward(null, rupees * 100, DEFAULT_SLABS);

  it("uses the price before the reward, not what the bill comes to after it", () => {
    expect(reward(40_999)).toEqual({ rewardPaise: 1_000_00 });
    // The bill for that phone, with the reward taken off, is in the slab below.
    expect(reward(39_999)).toEqual({ rewardPaise: 750_00 });
    expect(redeemPriceProblem(40_999_00, 1_000_00, 39_999_00)).toBeNull();
  });

  it("gives nothing below the first slab, and needs a price", () => {
    expect(reward(10_000)).toEqual({ rewardPaise: 500_00 });
    expect(reward(9_999).problem).toMatch(/No reward slab covers ₹9,999/);
    expect(redeemReward(null, null, DEFAULT_SLABS).problem).toMatch(/Enter the phone's price/);
  });

  it("keeps the amount of a voucher issued with one", () => {
    expect(redeemReward(750_00, null, DEFAULT_SLABS)).toEqual({ rewardPaise: 750_00 });
  });

  it("checks the price against the bill, made before or after the reward comes off", () => {
    expect(redeemPriceProblem(45_000_00, 1_000_00, 45_000_00)).toBeNull();
    expect(redeemPriceProblem(45_000_00, 1_000_00, 44_000_00)).toBeNull();
    // A share of a bill's total can be some paise out.
    expect(redeemPriceProblem(45_000_00, 1_000_00, 43_999_99)).toBeNull();
    // A higher price would earn a bigger reward; a lower one would short the customer.
    expect(redeemPriceProblem(80_000_00, 1_500_00, 75_000_00)).toMatch(/can't be more than ₹76,500/);
    expect(redeemPriceProblem(4_500_00, 500_00, 45_000_00)).toMatch(/more than the price you entered/);
  });

  it("says whether the bill already has the reward taken off", () => {
    expect(rewardAlreadyOff(45_000_00, 1_000_00, 44_000_00)).toBe(true);
    expect(rewardAlreadyOff(45_000_00, 1_000_00, 45_000_00)).toBe(false);
    expect(rewardAlreadyOff(45_000_00, 1_000_00, 44_500_00)).toBeNull();
    expect(rewardAlreadyOff(null, 1_000_00, 45_000_00)).toBeNull();
  });

  it("describes the rewards on offer", () => {
    expect(describeRewards(DEFAULT_SLABS)).toBe("₹500 to ₹3,000 off, depending on its price, for phones from ₹10,000.");
    expect(describeRewards([])).toMatch(/No reward slabs/);
  });
});
