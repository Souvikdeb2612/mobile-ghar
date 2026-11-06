import { describe, expect, it } from "vitest";
import {
  checkMonthlyCap,
  estimateCostPaise,
  formatMillipaise,
  formatPaise,
  formatPaiseNumber,
  millipaiseToRupeeString,
  paiseToInput,
  parseRupeePriceToMillipaise,
  parseRupeesToPaise,
} from "@/lib/money";

describe("money in paise", () => {
  it("formats with Indian grouping", () => {
    expect(formatPaise(10999900)).toBe("₹1,09,999");
    expect(formatPaise(1999950)).toBe("₹19,999.50");
    expect(formatPaise(50000)).toBe("₹500");
    expect(formatPaiseNumber(249900)).toBe("2,499");
  });

  it.each([
    ["1,09,999", 10999900],
    ["109999", 10999900],
    ["₹ 14,999.50", 1499950],
    ["Rs. 500", 50000],
    ["12000/-", 1200000],
    ["0.5", 50],
    ["0", 0],
  ])("parses %s", (input, paise) => {
    expect(parseRupeesToPaise(input)).toBe(paise);
  });

  it.each(["-5", "1.234", "abc", "", "1,0.5.0"])("rejects %s", (input) => {
    expect(parseRupeesToPaise(input)).toBeNull();
  });

  it("reads spreadsheet numbers without float errors", () => {
    expect(parseRupeesToPaise(14999.5)).toBe(1499950);
    expect(parseRupeesToPaise(0.29)).toBe(29);
  });

  it("round-trips edit form values", () => {
    expect(paiseToInput(1999950)).toBe("19999.50");
    expect(paiseToInput(2000000)).toBe("20000");
    expect(paiseToInput(5)).toBe("0.05");
  });
});

describe("WhatsApp prices and cost (docs/whatsapp.md)", () => {
  it("keeps fractions of a paisa", () => {
    expect(parseRupeePriceToMillipaise("0.8631")).toBe(86310);
    expect(parseRupeePriceToMillipaise("0.115")).toBe(11500);
    expect(parseRupeePriceToMillipaise("₹1")).toBe(100000);
    expect(parseRupeePriceToMillipaise("0.123456")).toBeNull();
    expect(millipaiseToRupeeString(86310)).toBe("0.8631");
    expect(millipaiseToRupeeString(11500)).toBe("0.115");
    expect(millipaiseToRupeeString(100000)).toBe("1.00");
    expect(formatMillipaise(86310)).toBe("₹0.8631");
  });

  it("matches the reference figures", () => {
    // recipients × price × 1.18
    expect(estimateCostPaise(200, 86310, 1800)).toBe(20369); // ≈ ₹200
    expect(estimateCostPaise(30000, 86310, 1800)).toBe(3055374); // ≈ ₹30,500
    expect(estimateCostPaise(300, 11500, 1800)).toBe(4071); // ≈ ₹40
    expect(estimateCostPaise(30000, 11500, 1800)).toBe(407100); // ≈ ₹4,070
    expect(estimateCostPaise(0, 86310, 1800)).toBe(0);
  });

  it("blocks offers that would go over the monthly cap", () => {
    expect(checkMonthlyCap(80000, 20000, 100000)).toEqual({ allowed: true, remainingPaise: 20000, afterPaise: 100000 });
    expect(checkMonthlyCap(80000, 20001, 100000).allowed).toBe(false);
    expect(checkMonthlyCap(120000, 0, 100000)).toEqual({ allowed: false, remainingPaise: 0, afterPaise: 120000 });
  });
});
