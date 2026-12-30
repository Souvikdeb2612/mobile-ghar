import { describe, expect, it } from "vitest";
import { supplierReviewReason } from "@/lib/supplier-review";

const generic = "Check item names, quantities and values in Tally.";
const blank = { name: "", quantity: null, amountPaise: null, ratePaise: null, imeis: [] };
const phone = { name: "Test phone", quantity: 1, amountPaise: 120000, ratePaise: 120000, imeis: ["490154203237518"] };

describe("supplier voucher reviews", () => {
  it("distinguishes blank inventory from missing fields without exposing serials", () => {
    expect(supplierReviewReason(generic, [blank])).toMatch(/^No stock details/);
    expect(supplierReviewReason(generic, [])).toMatch(/^No stock details/);
    const issue = supplierReviewReason(generic, [phone, { ...blank, name: "Test item", amountPaise: 100 }]);
    expect(issue).toContain("quantity");
    expect(issue).not.toContain(phone.imeis[0]);
    expect(supplierReviewReason(generic, [{ ...phone, amountPaise: null }])).toContain("item value");
    expect(supplierReviewReason("Check supplier", [])).toBe("Check supplier");
  });
});
