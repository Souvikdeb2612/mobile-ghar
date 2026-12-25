import { describe, expect, it } from "vitest";
import {
  addDays,
  addMonthsClamped,
  diffDays,
  financialYearStart,
  formatDateTime,
  formatPlainDate,
  isPlainDate,
  istDateOf,
  istMinutesOfDay,
  istToUtc,
  startOfMonthIST,
  startOfNextMonthIST,
} from "@/lib/dates";

describe("plain dates", () => {
  it("starts the financial year on 1 April", () => {
    expect(financialYearStart("2026-12-01")).toBe("2026-04-01");
    expect(financialYearStart("2026-04-01")).toBe("2026-04-01");
    expect(financialYearStart("2026-03-31")).toBe("2025-04-01");
  });


  it("clamps to the month's last day", () => {
    expect(addMonthsClamped("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonthsClamped("2028-01-31", 1)).toBe("2028-02-29");
    expect(addMonthsClamped("2026-01-31", 2)).toBe("2026-03-31");
    expect(addMonthsClamped("2026-08-31", 6)).toBe("2027-02-28");
    expect(addMonthsClamped("2026-12-15", 1)).toBe("2027-01-15");
    expect(addMonthsClamped("2026-03-31", -1)).toBe("2026-02-28");
  });

  it("validates and does day arithmetic", () => {
    expect(isPlainDate("2026-02-29")).toBe(false);
    expect(isPlainDate("2028-02-29")).toBe(true);
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(diffDays("2026-11-01", "2026-11-06")).toBe(5);
  });
});

describe("Asia/Kolkata", () => {
  it("finds the IST calendar day", () => {
    expect(istDateOf(new Date("2026-11-05T18:29:59Z"))).toBe("2026-11-05");
    expect(istDateOf(new Date("2026-11-05T18:30:00Z"))).toBe("2026-11-06");
  });

  it("converts IST times to UTC", () => {
    expect(istToUtc("2026-11-06", "10:00").toISOString()).toBe("2026-11-06T04:30:00.000Z");
    expect(istMinutesOfDay(new Date("2026-11-06T04:30:00Z"))).toBe(600);
  });

  it("finds month boundaries in IST", () => {
    const now = new Date("2026-11-30T20:00:00Z"); // 1 Dec, 01:30 IST
    expect(startOfMonthIST(now).toISOString()).toBe("2026-11-30T18:30:00.000Z");
    expect(startOfNextMonthIST(now).toISOString()).toBe("2026-12-31T18:30:00.000Z");
  });

  it("formats for display", () => {
    expect(formatPlainDate("2026-11-06")).toBe("6 Nov 2026");
    expect(formatDateTime(new Date("2026-11-06T04:30:00Z"))).toBe("6 Nov 2026, 10:00 am");
    expect(formatDateTime("2026-11-06T13:05:00Z")).toBe("6 Nov 2026, 6:35 pm");
  });
});
