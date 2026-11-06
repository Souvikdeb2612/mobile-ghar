import { describe, expect, it } from "vitest";
import { planRemindersForToday } from "@/lib/reminder-plan";

const D = (n: number) => `2026-11-${String(6 + n).padStart(2, "0")}`;
const plan = (waiting: Array<[number, number]>, capacity: number) =>
  Object.fromEntries(planRemindersForToday(D(0), new Map(waiting.map(([d, n]) => [D(d), n])), capacity));

describe("pacing reminders under the daily limit", () => {
  it("sends today's reminders today and leaves the rest for their own day", () => {
    expect(plan([[0, 10], [1, 10], [2, 10]], 250)).toEqual({ [D(0)]: 10 });
  });

  it("starts early when a day has more reminders than the limit", () => {
    // 600 due for day 3 with a limit of 250: 250 on day 3, 250 on day 2, 100 on day 1, none today.
    expect(plan([[3, 600]], 250)).toEqual({});
    // 900: 250 + 250 + 250 on days 3, 2, 1, so 150 must go today.
    expect(plan([[3, 900]], 250)).toEqual({ [D(3)]: 150 });
  });

  it("fills later days with later targets first", () => {
    expect(plan([[0, 10], [1, 300]], 250)).toEqual({ [D(0)]: 10, [D(1)]: 50 });
  });

  it("sends overdue catch-ups today", () => {
    expect(planRemindersForToday(D(0), new Map([["2026-11-01", 5]]), 250)).toEqual(new Map([[D(0), 5]]));
  });
});
