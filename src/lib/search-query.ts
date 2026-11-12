/**
 * How the search box reads what was typed (SPEC §3.2):
 * ten digits or +91 → mobile; 15 digits → IMEI; other codes with digits
 * → bill or card number (digits alone also match the end of a bill number);
 * anything else → part of a name.
 */
import { normaliseMobile } from "./phone";
import { normaliseCode } from "./utils";

export type SearchQuery =
  | { kind: "empty" }
  | { kind: "mobile"; mobile: string }
  | { kind: "imei"; imei: string }
  | { kind: "code"; code: string }
  | { kind: "name"; name: string };

export function classifySearch(raw: string): SearchQuery {
  const q = raw.replace(/\s+/g, " ").trim();
  if (q === "") return { kind: "empty" };

  const compact = q.replace(/[\s\-().]/g, "");
  if (/^\+?\d+$/.test(compact)) {
    const digits = compact.replace(/^\+/, "");
    if (digits.length === 15) return { kind: "imei", imei: digits };
    const mobile = normaliseMobile(compact);
    if (mobile) return { kind: "mobile", mobile };
    return { kind: "code", code: normaliseCode(q)! };
  }
  // Letters and digits with no spaces, e.g. MG/1234 or MG-0042: a bill or voucher card number.
  if (/\d/.test(q) && !q.includes(" ")) return { kind: "code", code: normaliseCode(q)! };
  return { kind: "name", name: q };
}

/**
 * The number at the end of a bill number, without leading zeros, so staff can
 * type just the number: MG/SIL/01234 → 1234. Null when it doesn't end in digits.
 * Matches the purchases_bill_tail_idx index expression.
 */
export function billTail(code: string): string | null {
  const tail = code.replace(/^.*[/-]/, "").replace(/^0+/, "");
  return /^\d+$/.test(tail) ? tail : null;
}

export function describeSearch(q: SearchQuery): string {
  switch (q.kind) {
    case "mobile":
      return "mobile number";
    case "imei":
      return "IMEI";
    case "code":
      return "bill or card number";
    case "name":
      return "name";
    default:
      return "";
  }
}
