/**
 * Indian mobile numbers (SPEC §6). Stored as E.164: +91 followed by 10 digits
 * starting 6–9. Input may have spaces and dashes and an optional +91, 91 or 0
 * prefix.
 */

const E164_IN = /^\+91[6-9]\d{9}$/;

export function normaliseMobile(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  let s = typeof raw === "number" ? (Number.isSafeInteger(raw) ? String(raw) : "") : String(raw);
  s = s.trim().replace(/[\s\-().]/g, "");
  if (s === "") return null;

  let digits: string;
  if (s.startsWith("+91")) digits = s.slice(3);
  else if (/^91\d{10}$/.test(s)) digits = s.slice(2);
  else if (/^0\d{10}$/.test(s)) digits = s.slice(1);
  else digits = s;

  if (!/^[6-9]\d{9}$/.test(digits)) return null;
  return `+91${digits}`;
}

export function isE164Mobile(s: string): boolean {
  return E164_IN.test(s);
}

/** +919000012345 → +91 90000 12345 */
export function formatMobile(e164: string | null | undefined): string {
  if (!e164) return "";
  if (!E164_IN.test(e164)) return e164;
  return `+91 ${e164.slice(3, 8)} ${e164.slice(8)}`;
}

/** +919000012345 → +91******2345 (for logs and the activity log). */
export function maskMobile(e164: string | null | undefined): string {
  if (!e164) return "";
  const digits = e164.replace(/\D/g, "");
  const last4 = digits.slice(-4);
  return `+91******${last4}`;
}

/** Masks anything that looks like an Indian mobile number inside free text. */
export function maskPhonesInText(text: string): string {
  return text.replace(/(?<!\d)(?:\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}(?!\d)/g, (match) =>
    maskMobile(match),
  );
}

/** Meta sends wa_id without the plus: 919000012345. */
export function waIdToE164(waId: string): string | null {
  return normaliseMobile(`+${waId.replace(/^\+/, "")}`);
}

/** Meta accepts the number in international format without the plus. */
export function e164ToWaId(e164: string): string {
  return e164.replace(/^\+/, "");
}
