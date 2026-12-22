import { describe, expect, it } from "vitest";
import { backLabel, findBackEntry } from "@/lib/back-target";

const origin = "http://localhost:3000";
const entries = (...paths: string[]) => paths.map((p, index) => ({ url: p.startsWith("http") ? p : origin + p, index }));

describe("findBackEntry", () => {
  it("goes back to the filtered list the user came from", () => {
    const list = entries("/emis?view=overdue&lender=3&page=2", "/emis/7");
    expect(findBackEntry(list, 1, origin + "/emis/7")?.url).toBe(origin + "/emis?view=overdue&lender=3&page=2");
  });

  it("steps over a form and the same page after saving", () => {
    const list = entries("/customers?q=ravi", "/customers/12", "/customers/12/edit", "/customers/12?saved=1");
    expect(findBackEntry(list, 3, origin + "/customers/12?saved=1")?.url).toBe(origin + "/customers?q=ravi");
  });

  it("steps over abandoned add forms", () => {
    const list = entries("/rewards", "/customers/new?mobile=9876543210", "/customers/5");
    expect(findBackEntry(list, 2, origin + "/customers/5")?.url).toBe(origin + "/rewards");
  });

  it("keeps the redeem step, which isn't skipped", () => {
    const list = entries("/rewards/redeem?card=VIP1", "/customers/5/purchases/new?redeemCard=VIP1", "/customers/5");
    expect(findBackEntry(list, 2, origin + "/customers/5")?.url).toBe(origin + "/rewards/redeem?card=VIP1");
  });

  it("never goes back to the sign-in page or another site", () => {
    expect(findBackEntry(entries("/sign-in", "/customers/5"), 1, origin + "/customers/5")).toBeNull();
    expect(findBackEntry(entries("https://example.com/", "/customers/5"), 1, origin + "/customers/5")).toBeNull();
  });

  it("returns nothing on the first page of a tab", () => {
    expect(findBackEntry(entries("/emis/7"), 0, origin + "/emis/7")).toBeNull();
  });
});

describe("backLabel", () => {
  it("names the page by its route", () => {
    expect(backLabel(origin + "/emis?view=overdue", { href: "/customers/1", label: "Ravi" })).toBe("EMIs");
    expect(backLabel(origin + "/rewards/redeem?card=X", { href: "/rewards", label: "Rewards" })).toBe("Redeem voucher");
    expect(backLabel(origin + "/reports/sales/4", { href: "/", label: "Dashboard" })).toBe("Sale");
  });

  it("keeps the link's own label when it is the same page, so it can name the customer", () => {
    expect(backLabel(origin + "/customers/12#purchase-3", { href: "/customers/12", label: "Ravi Kumar" })).toBe("Ravi Kumar");
  });
});
