/** Reads the offer wizard's URL parameters into campaign filters. */
import { addMonthsClamped, isPlainDate, todayIST } from "@/lib/dates";
import { LANGUAGE_CODES, type Language } from "@/lib/schemas";
import type { CampaignFilters } from "@/server/db/schema";

const ids = (values: string[]) => values.filter((v) => /^\d+$/.test(v)).map(Number);

export function filtersFromParams(p: URLSearchParams, today = todayIST()): CampaignFilters {
  const f: CampaignFilters = {};
  const brandIds = ids(p.getAll("brand"));
  if (brandIds.length) f.brandIds = brandIds;
  const lenderIds = ids(p.getAll("lender"));
  if (lenderIds.length) f.lenderIds = lenderIds;
  const model = p.get("model")?.trim();
  if (model) f.model = model;
  const payment = p.get("payment");
  if (payment === "cash" || payment === "finance") f.paymentType = payment;
  const emi = p.get("emi");
  if (emi === "yes" || emi === "no") f.activeEmi = emi;
  const langs = p.getAll("lang").filter((l): l is Language => (LANGUAGE_CODES as string[]).includes(l));
  if (langs.length && langs.length < LANGUAGE_CODES.length) f.languages = langs;

  // "Bought between N and M months ago" turns into dates; explicit dates win.
  const minMonths = Number(p.get("minMonths"));
  const maxMonths = Number(p.get("maxMonths"));
  if (p.get("maxMonths") && Number.isInteger(maxMonths) && maxMonths > 0) f.purchasedFrom = addMonthsClamped(today, -maxMonths);
  if (p.get("minMonths") && Number.isInteger(minMonths) && minMonths >= 0) f.purchasedTo = addMonthsClamped(today, -minMonths);
  const from = p.get("from");
  const to = p.get("to");
  if (from && isPlainDate(from)) f.purchasedFrom = from;
  if (to && isPlainDate(to)) f.purchasedTo = to;
  return f;
}

export function toSearchParams(sp: Record<string, string | string[] | undefined>): URLSearchParams {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) {
    if (Array.isArray(v)) v.forEach((x) => p.append(k, x));
    else if (typeof v === "string") p.set(k, v);
  }
  return p;
}
