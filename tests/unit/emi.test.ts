import { describe, expect, it } from "vitest";
import {
  balancePaise,
  carriedPaidPaise,
  dueDateOf,
  emiSchedule,
  emiTermsProblems,
  instalmentDueDate,
  instalmentsPaid,
  nextDueDate,
  nextInstalmentNo,
} from "@/lib/emi";
import { AUTO_CLOSE_REASON, statusAfterChange } from "@/server/services/emis";
import { SYSTEM_ACTOR } from "@/server/actor";

const plan = { emiAmountPaise: 2_499_00, tenureMonths: 6, advanceEmis: 0, firstDueDate: "2026-01-31", paidAmountPaise: 0 };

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

describe("EMIs paid in advance (SPEC §3.3)", () => {
  // 10 EMIs in all, 2 of them paid at the counter; the first one due after the sale is on 2 December.
  const adv = { emiAmountPaise: 2_375_00, tenureMonths: 10, advanceEmis: 2, firstDueDate: "2026-12-02", paidAmountPaise: 2_375_00 * 2 };

  it("counts them as paid and starts the due dates at the first EMI date", () => {
    expect(instalmentsPaid(adv)).toBe(2);
    expect(nextInstalmentNo(adv)).toBe(3);
    expect(nextDueDate(adv)).toBe("2026-12-02");
    expect(dueDateOf(adv, 1)).toBeNull();
    expect(dueDateOf(adv, 2)).toBeNull();
    expect(dueDateOf(adv, 3)).toBe("2026-12-02");
    expect(dueDateOf(adv, 10)).toBe("2027-07-02");
    expect(balancePaise(adv)).toBe(2_375_00 * 8);
  });

  it("lists them first in the schedule, without a due date", () => {
    const rows = emiSchedule(adv, "2026-11-11");
    expect(rows).toHaveLength(10);
    expect(rows.slice(0, 3).map((r) => [r.state, r.dueDate])).toEqual([
      ["advance", null],
      ["advance", null],
      ["upcoming", "2026-12-02"],
    ]);
    expect(rows.at(-1)!.dueDate).toBe("2027-07-02");
  });

  it("moves on as later EMIs are paid, and ends after the last", () => {
    expect(nextDueDate({ ...adv, paidAmountPaise: 2_375_00 * 3 })).toBe("2027-01-02");
    expect(nextDueDate({ ...adv, paidAmountPaise: 2_375_00 * 10 })).toBeNull();
  });

  it("changes nothing for plans without them", () => {
    for (let n = 1; n <= 6; n++) expect(dueDateOf(plan, n)).toBe(instalmentDueDate(plan.firstDueDate, n));
  });

  it("rejects advance EMIs that don't fit the plan", () => {
    expect(emiTermsProblems(adv)).toEqual([]);
    expect(emiTermsProblems({ ...adv, advanceEmis: 10 })[0]).toMatch(/fewer than the number of EMIs/);
    expect(emiTermsProblems({ ...adv, advanceEmis: -1 })[0]).toMatch(/0 or more/);
    expect(emiTermsProblems({ ...adv, paidAmountPaise: 2_375_00 })[0]).toMatch(/must include the EMIs paid in advance/);
  });

  describe("when the terms change without a new amount paid", () => {
    const emi = 2_375_00;

    it("adds advance EMIs to what was already paid, so the next due date stays", () => {
      const before = { ...adv, advanceEmis: 0, paidAmountPaise: emi };
      expect(nextDueDate(before)).toBe("2027-01-02");
      const paid = carriedPaidPaise(before, adv);
      expect(paid).toBe(emi * 3);
      expect(nextDueDate({ ...adv, paidAmountPaise: paid })).toBe("2027-01-02");
    });

    it("takes away advance EMIs that were entered by mistake", () => {
      expect(carriedPaidPaise(adv, { ...adv, advanceEmis: 1 })).toBe(emi);
      expect(carriedPaidPaise(adv, { ...adv, advanceEmis: 0 })).toBe(0);
      expect(nextDueDate({ ...adv, advanceEmis: 0, paidAmountPaise: 0 })).toBe("2026-12-02");
    });

    it("works the advance EMIs out again at a new EMI amount", () => {
      const after = { ...adv, emiAmountPaise: 1_500_00 };
      expect(carriedPaidPaise({ ...adv, paidAmountPaise: emi * 3 }, after)).toBe(1_500_00 * 2 + emi);
      expect(nextDueDate({ ...after, paidAmountPaise: carriedPaidPaise(adv, after) })).toBe("2026-12-02");
    });

    it("never goes past the plan's total", () => {
      expect(carriedPaidPaise({ ...adv, advanceEmis: 0, paidAmountPaise: emi * 10 }, adv)).toBe(emi * 10);
    });

    it("leaves the amount alone when nothing about the advance EMIs changes", () => {
      expect(carriedPaidPaise({ ...adv, paidAmountPaise: emi * 4 + 100_00 }, adv)).toBe(emi * 4 + 100_00);
      expect(carriedPaidPaise({ ...plan, paidAmountPaise: 2_499_00 * 2 }, plan)).toBe(2_499_00 * 2);
    });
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
