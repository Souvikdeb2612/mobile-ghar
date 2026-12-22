import { describe, expect, it } from "vitest";
import { can, PERMISSIONS } from "@/lib/permissions";

describe("permission table (SPEC §3.7)", () => {
  const staffCan = ["view", "editRecords", "sendReminder", "issueRedeemVouchers"];
  const adminOnly = ["cancelVouchers", "archive", "sendOffers", "runImports", "viewActivity", "viewReports", "manageSettings"];

  it("matches the spec", () => {
    expect(Object.keys(PERMISSIONS).sort()).toEqual([...staffCan, ...adminOnly].sort());
    for (const p of staffCan) {
      expect(can("staff", p as never)).toBe(true);
      expect(can("admin", p as never)).toBe(true);
    }
    for (const p of adminOnly) {
      expect(can("staff", p as never)).toBe(false);
      expect(can("admin", p as never)).toBe(true);
    }
  });

  it("denies when signed out", () => {
    expect(can(null, "view")).toBe(false);
  });
});
