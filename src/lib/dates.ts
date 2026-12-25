/**
 * Dates and times. Calendar days (due dates, purchase dates, voucher expiry) are
 * plain 'YYYY-MM-DD' strings with no time zone. Instants are UTC Date objects.
 * Business logic and display use Asia/Kolkata, which has no daylight saving,
 * so IST is always UTC+05:30.
 */

export type PlainDate = string;

export const SHOP_TIME_ZONE = "Asia/Kolkata";
const IST_OFFSET_MS = 330 * 60_000;
const PLAIN_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function parsePlainDate(s: string): { y: number; m: number; d: number } | null {
  const match = PLAIN_DATE_RE.exec(s);
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (m < 1 || m > 12 || d < 1 || d > daysInMonth(y, m)) return null;
  return { y, m, d };
}

export function isPlainDate(s: unknown): s is PlainDate {
  return typeof s === "string" && parsePlainDate(s) !== null;
}

function mustParse(s: PlainDate) {
  const p = parsePlainDate(s);
  if (!p) throw new Error(`Invalid date: ${s}`);
  return p;
}

export function makePlainDate(y: number, m: number, d: number): PlainDate {
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** m is 1–12. */
export function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/**
 * Adds whole months, keeping the day of the month. If that day doesn't exist
 * in the target month, uses the month's last day (31 Jan + 1 month = 28/29 Feb).
 */
export function addMonthsClamped(date: PlainDate, months: number): PlainDate {
  const { y, m, d } = mustParse(date);
  const index = y * 12 + (m - 1) + months;
  const ny = Math.floor(index / 12);
  const nm = (index % 12) + 1;
  return makePlainDate(ny, nm, Math.min(d, daysInMonth(ny, nm)));
}

export function addDays(date: PlainDate, days: number): PlainDate {
  const { y, m, d } = mustParse(date);
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return t.toISOString().slice(0, 10);
}

/** The first day (1 April) of the Indian financial year a date falls in. */
export function financialYearStart(date: PlainDate): PlainDate {
  const { y, m } = mustParse(date);
  return makePlainDate(m >= 4 ? y : y - 1, 4, 1);
}

/** Whole days from a to b (b − a). */
export function diffDays(a: PlainDate, b: PlainDate): number {
  const pa = mustParse(a);
  const pb = mustParse(b);
  return Math.round((Date.UTC(pb.y, pb.m - 1, pb.d) - Date.UTC(pa.y, pa.m - 1, pa.d)) / 86_400_000);
}

/** The IST calendar day of an instant. */
export function istDateOf(instant: Date): PlainDate {
  return new Date(instant.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

export function todayIST(now: Date = new Date()): PlainDate {
  return istDateOf(now);
}

/** Minutes since IST midnight. */
export function istMinutesOfDay(now: Date = new Date()): number {
  const shifted = new Date(now.getTime() + IST_OFFSET_MS);
  return shifted.getUTCHours() * 60 + shifted.getUTCMinutes();
}

/** "10:00" → 600. Returns null for anything else. */
export function parseTimeOfDay(s: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(s);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

/** The UTC instant for an IST date and "HH:MM" time. */
export function istToUtc(date: PlainDate, time = "00:00"): Date {
  const { y, m, d } = mustParse(date);
  const minutes = parseTimeOfDay(time) ?? 0;
  return new Date(Date.UTC(y, m - 1, d, 0, minutes) - IST_OFFSET_MS);
}

/** Start of the IST calendar month containing `now`, as a UTC instant. */
export function startOfMonthIST(now: Date = new Date()): Date {
  const today = todayIST(now);
  return istToUtc(`${today.slice(0, 8)}01`);
}

export function startOfNextMonthIST(now: Date = new Date()): Date {
  const first = `${todayIST(now).slice(0, 8)}01`;
  return istToUtc(addMonthsClamped(first, 1));
}

/** Months between two plain dates, ignoring days (for "bought 18–30 months ago"). */
export function monthsAgo(today: PlainDate, months: number): PlainDate {
  return addMonthsClamped(today, -months);
}

const plainDateFormat = new Intl.DateTimeFormat("en-IN", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

const dateTimeFormat = new Intl.DateTimeFormat("en-IN", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
  timeZone: SHOP_TIME_ZONE,
});

/** '2026-11-06' → '6 Nov 2026' */
export function formatPlainDate(date: PlainDate | null | undefined): string {
  if (!date) return "";
  const p = parsePlainDate(date);
  if (!p) return date;
  return plainDateFormat.format(new Date(Date.UTC(p.y, p.m - 1, p.d)));
}

/** An instant in IST: '6 Nov 2026, 10:00 am' */
export function formatDateTime(value: Date | string | null | undefined): string {
  if (!value) return "";
  const d = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(d.getTime())) return "";
  // Newer Node and browser versions write "AM" for en-IN, older ones "am", and some put a narrow space before it.
  return dateTimeFormat.format(d).replace(/\s([ap]m)$/i, (_, period: string) => " " + period.toLowerCase());
}

/** 'today', 'yesterday', '3 days ago', or the date for older times. */
export function formatRelativeDay(value: Date | string | null | undefined, now: Date = new Date()): string {
  if (!value) return "never";
  const d = typeof value === "string" ? new Date(value) : value;
  const days = diffDays(istDateOf(d), istDateOf(now));
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  if (days < 30) return `${days} days ago`;
  return `on ${formatPlainDate(istDateOf(d))}`;
}
