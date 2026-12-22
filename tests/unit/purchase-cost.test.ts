import { describe, expect, it } from "vitest";
import { costTotals, saleCost, unitCostsByImei, type CostVoucher } from "@/lib/purchase-cost";

const A = "352099001761481";
const B = "490154203237518";

const voucher = (over: Partial<CostVoucher>): CostVoucher => ({
  id: 1, voucherDate: "2026-11-01", invoicePaise: 2_360_000,
  items: [{ quantity: 2, amountPaise: 2_000_000, imeis: [A, B] }], ...over,
});

describe("unitCostsByImei", () => {
  it("shares the invoice total, GST included, over the items and their units", () => {
    const costs = unitCostsByImei([voucher({})]);
    expect(costs.get(A)).toEqual([{ voucherId: 1, voucherDate: "2026-11-01", costPaise: 1_180_000 }]);
    expect(costs.get(B)?.[0]?.costPaise).toBe(1_180_000);
  });

  it("weights each item by its value", () => {
    const costs = unitCostsByImei([voucher({ invoicePaise: 3_540_000, items: [
      { quantity: 1, amountPaise: 2_000_000, imeis: [A] },
      { quantity: 2, amountPaise: 1_000_000, imeis: [] },
    ] })]);
    expect(costs.get(A)?.[0]?.costPaise).toBe(2_360_000);
    expect(costs.size).toBe(1);
  });

  it("skips vouchers it can't cost on the same basis as sales", () => {
    expect(unitCostsByImei([voucher({ invoicePaise: null })]).size).toBe(0);
    expect(unitCostsByImei([voucher({ items: [{ quantity: null, amountPaise: 2_000_000, imeis: [A] }] })]).size).toBe(0);
    expect(unitCostsByImei([voucher({ items: [
      { quantity: 1, amountPaise: 2_000_000, imeis: [A] }, { quantity: 1, amountPaise: null, imeis: [] },
    ] })]).size).toBe(0);
  });
});

describe("saleCost", () => {
  const costs = unitCostsByImei([
    voucher({ id: 1, voucherDate: "2026-10-01", invoicePaise: 2_000_000 }),
    voucher({ id: 2, voucherDate: "2026-11-15", invoicePaise: 3_000_000 }),
  ]);

  it("uses the newest purchase on or before the sale date", () => {
    expect(saleCost({ date: "2026-11-20", imei1: A, imei2: null }, costs)?.voucherId).toBe(2);
    expect(saleCost({ date: "2026-11-01", imei1: A, imei2: null }, costs)?.voucherId).toBe(1);
    expect(saleCost({ date: "2026-09-30", imei1: A, imei2: null }, costs)).toBeNull();
  });

  it("matches either IMEI of a dual-SIM phone", () => {
    expect(saleCost({ date: "2026-11-20", imei1: "356938035643809", imei2: B }, costs)?.costPaise).toBe(1_500_000);
    expect(saleCost({ date: "2026-11-20", imei1: null, imei2: null }, costs)).toBeNull();
  });
});

it("totals cost and profit over matched sales only", () => {
  const costs = unitCostsByImei([voucher({})]);
  expect(costTotals([
    { date: "2026-11-02", imei1: A, imei2: null, amountPaise: 1_300_000 },
    { date: "2026-11-02", imei1: B, imei2: null, amountPaise: 1_100_000 },
    { date: "2026-11-02", imei1: "356938035643809", imei2: null, amountPaise: 900_000 },
  ], costs)).toEqual({ costedPieces: 2, costPaise: 2_360_000, costedSalesPaise: 2_400_000, profitPaise: 40_000 });
});
