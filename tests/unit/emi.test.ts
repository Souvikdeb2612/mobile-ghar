import { describe, expect, it } from "vitest";
import {
  balancePaise,
  emiSchedule,
  emiTermsProblems,
  instalmentDueDate,
  instalmentsPaid,
  nextDueDate,
  nextInstalmentNo,
} from "@/lib/emi";
import { AUTO_CLOSE_REASON, statusAfterChange } from "@/server/services/emis";
import { SYSTEM_ACTOR } from "@/server/actor";

const plan = { emiAmountPaise: 2_499_00, tenureMonths: 6, firstDueDate: "2026-01-31", paidAmountPaise: 0 };

describe("EMI schedule (SPEC §3.3)", () => {
  it("keeps the same day of the month, or the last day when it doesn't exist", () => {
    expect([1, 2, 3, 4, 5, 6].map((n) => instalmentDueDate(plan.firstDueDate, n))).toEqual([
      "2026-01-31",
      "2026-02-28",
      "2026-03-31",
      "2026-04-30",
      "2026-05-31",
      "2026-06-30",
    ]);
    expect(instalmentDueDate("2027-12-31", 3)).toBe("2028-02-29");
  });

  it("rounds instalments paid down and finds the next due date", () => {
    const p = { ...plan, paidAmountPaise: 2_499_00 * 2 + 100_00 };
    expect(instalmentsPaid(p)).toBe(2);
    expect(nextInstalmentNo(p)).toBe(3);
    expect(nextDueDate(p)).toBe("2026-03-31");
    expect(balancePaise(p)).toBe(2_499_00 * 6 - (2_499_00 * 2 + 100_00));
  });

  it("has no next due date once fully paid", () => {
    const p = { ...plan, paidAmountPaise: 2_499_00 * 6 };
    expect(instalmentsPaid(p)).toBe(6);
    expect(nextDueDate(p)).toBeNull();
    expect(balancePaise(p)).toBe(0);
  });

  it("marks schedule rows", () => {
    const rows = emiSchedule({ ...plan, paidAmountPaise: 2_499_00 + 1_000_00 }, "2026-03-31");
    expect(rows.map((r) => r.state)).toEqual(["paid", "overdue", "due_today", "upcoming", "upcoming", "upcoming"]);
    expect(rows[1]!.partPaidPaise).toBe(1_000_00);
  });

  it("rejects impossible terms", () => {
    expect(emiTermsProblems(plan)).toEqual([]);
    expect(emiTermsProblems({ ...plan, emiAmountPaise: 0 })[0]).toMatch(/EMI amount/);
    expect(emiTermsProblems({ ...plan, tenureMonths: 0 })[0]).toMatch(/Number of EMIs/);
    expect(emiTermsProblems({ ...plan, paidAmountPaise: 2_499_00 * 7 })[0]).toMatch(/can't be more/);
  });
});

describe("closing plans", () => {
  const now = new Date("2026-11-06T05:00:00Z");
  const open = { status: "active" as const, closeReason: null, closedAt: null, closedBy: null };

  it("closes automatically when fully paid", () => {
    const s = statusAfterChange(open, { ...plan, paidAmountPaise: 2_499_00 * 6 }, SYSTEM_ACTOR, now);
    expect(s.status).toBe("closed");
    expect(s.closeReason).toBe(AUTO_CLOSE_REASON);
    expect(s.nextDueDate).toBeNull();
  });

  it("reopens an auto-closed plan when a correction leaves a balance", () => {
    const closed = { status: "closed" as const, closeReason: AUTO_CLOSE_REASON, closedAt: now, closedBy: null };
    const s = statusAfterChange(closed, { ...plan, paidAmountPaise: 2_499_00 * 5 }, SYSTEM_ACTOR, now);
    expect(s.status).toBe("active");
    expect(s.nextDueDate).toBe("2026-06-30");
  });

  it("keeps a plan the admin closed closed", () => {
    const closed = { status: "closed" as const, closeReason: "Phone returned", closedAt: now, closedBy: "u1" };
    const s = statusAfterChange(closed, { ...plan, paidAmountPaise: 0 }, SYSTEM_ACTOR, now);
    expect(s.status).toBe("closed");
    expect(s.closeReason).toBe("Phone returned");
  });
});
