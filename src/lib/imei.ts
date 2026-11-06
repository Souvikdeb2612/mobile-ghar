/**
 * IMEI: 15 digits with a valid Luhn check digit (SPEC §6). Stored without
 * spaces, shown in groups: 35 209900 176148 1.
 */

export function luhnValid(digits: string): boolean {
  if (!/^\d+$/.test(digits)) return false;
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let n = digits.charCodeAt(i) - 48;
    if (double) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    double = !double;
  }
  return sum % 10 === 0;
}

/** The digit that makes `partial + digit` Luhn-valid. */
export function luhnCheckDigit(partial: string): number {
  for (let d = 0; d <= 9; d++) {
    if (luhnValid(`${partial}${d}`)) return d;
  }
  throw new Error("unreachable");
}

/** Strips spaces and dashes. Numbers from spreadsheets are converted exactly when safe. */
export function normaliseImei(raw: unknown): string {
  if (raw === null || raw === undefined) return "";
  if (typeof raw === "number") return String(raw);
  return String(raw).trim().replace(/[\s\-.]/g, "");
}

export function isValidImei(s: string): boolean {
  return /^\d{15}$/.test(s) && luhnValid(s);
}

/** A plain-English reason the value isn't a valid IMEI, or null if it is. */
export function imeiProblem(raw: unknown): string | null {
  const original = raw === null || raw === undefined ? "" : String(raw).trim();
  if (/^\d(\.\d+)?e\+\d+$/i.test(original)) {
    return `IMEI "${original}" was turned into a number by the spreadsheet. Format the column as text and export again.`;
  }
  const s = normaliseImei(raw);
  if (s === "") return "IMEI is missing.";
  if (!/^\d+$/.test(s)) return `IMEI "${original}" should contain digits only.`;
  if (s.length !== 15) return `IMEI should be 15 digits; "${original}" has ${s.length}.`;
  if (!luhnValid(s)) return `IMEI ${formatImei(s)} fails the check-digit test. Check for a typo.`;
  return null;
}

export function formatImei(s: string | null | undefined): string {
  if (!s) return "";
  if (!/^\d{15}$/.test(s)) return s;
  return `${s.slice(0, 2)} ${s.slice(2, 8)} ${s.slice(8, 14)} ${s.slice(14)}`;
}
