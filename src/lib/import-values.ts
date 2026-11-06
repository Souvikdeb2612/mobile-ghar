/**
 * Reading values from Tally exports and shop spreadsheets (SPEC §3.8).
 * Dates are read day-first, as written in India.
 */
import { daysInMonth, isPlainDate, makePlainDate, type PlainDate } from "./dates";
import type { Language } from "./schemas";

export type Cell = string | number | boolean | null;

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};

function fullYear(y: number): number {
  if (y >= 100) return y;
  return y >= 70 ? 1900 + y : 2000 + y;
}

function valid(y: number, m: number, d: number): PlainDate | null {
  if (m < 1 || m > 12 || d < 1 || d > daysInMonth(y, m) || y < 1900 || y > 2100) return null;
  return makePlainDate(y, m, d);
}

/** Excel stores dates as days since 30 Dec 1899. */
export function excelSerialToDate(serial: number): PlainDate | null {
  if (!Number.isFinite(serial) || serial < 1 || serial > 80_000) return null;
  const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(serial) * 86_400_000);
  return d.toISOString().slice(0, 10);
}

/**
 * Accepts 2026-11-06, 06/11/2026, 6-11-26, 06.11.2026, 6-Nov-2026, 6 Nov 26,
 * 1-Apr-25 (Tally) and Excel date serials. Returns null if it can't be read.
 */
export function parseFlexibleDate(value: Cell): PlainDate | null {
  if (value === null || value === "" || typeof value === "boolean") return null;
  if (typeof value === "number") return excelSerialToDate(value);
  const s = value.trim();
  if (isPlainDate(s)) return s;
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/.exec(s);
  if (m) return valid(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(s);
  if (m) return valid(fullYear(Number(m[3])), Number(m[2]), Number(m[1]));
  m = /^(\d{1,2})[\s/.-]+([a-z]{3,9})[\s/.,-]+(\d{2}|\d{4})$/i.exec(s);
  if (m) {
    const month = MONTHS[m[2]!.toLowerCase().slice(0, 3)];
    return month ? valid(fullYear(Number(m[3])), month, Number(m[1])) : null;
  }
  if (/^\d{5}(\.\d+)?$/.test(s)) return excelSerialToDate(Number(s));
  return null;
}

export function cellText(value: Cell): string {
  if (value === null) return "";
  if (typeof value === "number") return String(value);
  return String(value).trim();
}

/** "Finance", "EMI", "Bajaj" → finance; "Cash", "UPI", "Card" → cash. */
export function parsePaymentType(value: Cell): "cash" | "finance" | null {
  const s = cellText(value).toLowerCase();
  if (!s) return null;
  if (/fin|emi|loan|credit|bajaj|hdb|idfc|tvs|dmi|chola/.test(s)) return "finance";
  if (/cash|upi|card|neft|imps|paid|online/.test(s)) return "cash";
  return null;
}

export function parseLanguage(value: Cell): Language | null {
  const s = cellText(value).toLowerCase();
  if (!s) return null;
  if (["en", "eng", "english"].includes(s)) return "en";
  if (["hi", "hin", "hindi"].includes(s)) return "hi";
  if (["bn", "ben", "bengali", "bangla"].includes(s)) return "bn";
  if (["as", "asm", "assamese", "asomiya", "axomiya"].includes(s)) return "as";
  return null;
}

export function parseItemType(value: Cell): "phone" | "other" | null {
  const s = cellText(value).toLowerCase();
  if (!s) return null;
  if (/phone|mobile|handset|smart/.test(s)) return "phone";
  return "other";
}

/** Header names compared loosely: case, punctuation and extra spaces ignored. */
export function normaliseHeader(h: string): string {
  return h
    .toLowerCase()
    .replace(/[._:#()\-/\\]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
