/**
 * Money is integer paise everywhere except on screen (CLAUDE.md conventions).
 * WhatsApp prices have fractions of a paisa, so they are kept as integer
 * millipaise (1 rupee = 100 paise = 100,000 millipaise) and GST as basis
 * points (18% = 1800).
 */

const inrWhole = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});
const inrPaise = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const numWhole = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });
const numPaise = new Intl.NumberFormat("en-IN", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** 10999900 → ₹1,09,999 ; 1999950 → ₹19,999.50 */
export function formatPaise(paise: number | null | undefined): string {
  if (paise === null || paise === undefined) return "";
  return paise % 100 === 0 ? inrWhole.format(paise / 100) : inrPaise.format(paise / 100);
}

/** Like formatPaise without the ₹ sign, for message templates that print it themselves. */
export function formatPaiseNumber(paise: number): string {
  return paise % 100 === 0 ? numWhole.format(paise / 100) : numPaise.format(paise / 100);
}

/**
 * Parses rupees as typed or exported ("1,09,999", "₹ 14,999.50", "12000/-",
 * or a spreadsheet number) into paise. Returns null if it isn't a valid,
 * non-negative amount with at most two decimals.
 */
export function parseRupeesToPaise(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "number") {
    if (!Number.isFinite(raw) || raw < 0) return null;
    const paise = Math.round(raw * 100);
    return Number.isSafeInteger(paise) ? paise : null;
  }
  const s = String(raw)
    .trim()
    .replace(/^(₹|rs\.?|inr)\s*/i, "")
    .replace(/\/-$/, "")
    .replace(/[,\s]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const [whole, frac = ""] = s.split(".");
  const paise = Number(whole) * 100 + Number(`${frac}00`.slice(0, 2));
  return Number.isSafeInteger(paise) ? paise : null;
}

/** For edit forms: 1999950 → "19999.50", 2000000 → "20000". */
export function paiseToInput(paise: number | null | undefined): string {
  if (paise === null || paise === undefined) return "";
  const whole = Math.floor(paise / 100);
  const frac = paise % 100;
  return frac === 0 ? String(whole) : `${whole}.${String(frac).padStart(2, "0")}`;
}

/** "0.8631" (rupees) → 86310 millipaise. Up to five decimals. */
export function parseRupeePriceToMillipaise(raw: string): number | null {
  const s = raw.trim().replace(/^₹\s*/, "");
  if (!/^\d+(\.\d{1,5})?$/.test(s)) return null;
  const [whole, frac = ""] = s.split(".");
  const mp = Number(whole) * 100_000 + Number(`${frac}00000`.slice(0, 5));
  return Number.isSafeInteger(mp) ? mp : null;
}

/** 86310 → "0.8631" (rupees, at least two decimals). */
export function millipaiseToRupeeString(mp: number): string {
  const whole = Math.floor(mp / 100_000);
  let frac = String(mp % 100_000).padStart(5, "0").replace(/0+$/, "");
  if (frac.length < 2) frac = frac.padEnd(2, "0");
  return `${whole}.${frac}`;
}

export function formatMillipaise(mp: number): string {
  return `₹${millipaiseToRupeeString(mp)}`;
}

/** Basis points → "18%". */
export function formatBasisPoints(bp: number): string {
  return `${(bp / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}%`;
}

/**
 * Estimated cost in paise: recipients × price × (1 + GST), rounded to the
 * nearest paisa (docs/whatsapp.md).
 */
export function estimateCostPaise(
  recipients: number,
  priceMillipaise: number,
  gstBasisPoints: number,
): number {
  return Math.round((recipients * priceMillipaise * (10_000 + gstBasisPoints)) / 10_000_000);
}

export type CapCheck = { allowed: boolean; remainingPaise: number; afterPaise: number };

/** Offers may not take this month's offer spend over the cap (SPEC §3.4 step 4). */
export function checkMonthlyCap(spentPaise: number, estimatePaise: number, capPaise: number): CapCheck {
  const afterPaise = spentPaise + estimatePaise;
  return {
    allowed: afterPaise <= capPaise,
    remainingPaise: Math.max(0, capPaise - spentPaise),
    afterPaise,
  };
}
