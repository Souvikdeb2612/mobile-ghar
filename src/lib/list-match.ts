/**
 * Recognising lenders and brands in imported files (SPEC §3.8). Each list
 * entry has a name and other names (aliases) that the admin can edit, such as
 * "TVS Finance" for TVS Credit or "SM-" for Samsung model codes.
 */

/** Case and spacing ignored: how names in the lists are compared. */
export function listKey(name: string): string {
  return name.toLowerCase().replace(/\s+/g, " ").trim();
}

/**
 * A lender or Tally ledger name reduced to its core, so "BAJAJ FINANCE LIMITED
 * (DEBTOR)", "Bajaj Finance Ltd A/c" and "Bajaj Finance" compare equal.
 * Bracketed notes, punctuation and words such as Limited, Ltd, Pvt, Debtors
 * and A/c are ignored. (A lender that is also a bank needs more than its name
 * to match a ledger; see the import.)
 */
export function lenderKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/\([^)]*\)/g, " ")
    .replace(/\ba\s*\/\s*c\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\b(?:debtors?|creditors?|limited|ltd|pvt|private|the|company|co|account)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** How a brand name or other name is compared: upper case, single spaces. */
export function brandKey(name: string): string {
  return name.toUpperCase().replace(/\s+/g, " ").trim();
}

/** Other names as typed by the admin: trimmed, blanks dropped, repeats removed. */
export function cleanAliases(raw: string[], key: (s: string) => string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of raw) {
    const alias = value.replace(/\s+/g, " ").trim();
    const k = key(alias);
    if (!alias || !k || seen.has(k)) continue;
    seen.add(k);
    out.push(alias);
  }
  return out;
}

export type ListEntryNames = { id: number; name: string; aliases: string[] };

/** Every name and other name of a list, keyed for exact lookups. */
export function nameIndex(entries: ListEntryNames[], key: (s: string) => string): Map<string, number> {
  const index = new Map<string, number>();
  for (const e of entries) {
    for (const n of [e.name, ...e.aliases]) {
      const k = key(n);
      if (k && !index.has(k)) index.set(k, e.id);
    }
  }
  return index;
}

export type BrandMatcher = Array<{ id: number; term: string }>;

export function brandMatcher(entries: ListEntryNames[]): BrandMatcher {
  const terms: BrandMatcher = [];
  for (const e of entries) {
    for (const n of [e.name, ...e.aliases]) {
      const term = brandKey(n);
      if (term) terms.push({ id: e.id, term });
    }
  }
  return terms;
}

const alnum = (c: string | undefined) => c !== undefined && /[A-Z0-9]/.test(c);
const letter = (c: string | undefined) => c !== undefined && /[A-Z]/.test(c);

/**
 * The brand named in an item name such as "SM-A176B (A17 5G 6/128GB)" or
 * "RM C83 5G BLOOMING PURPLE". A name must start a word; it may run into a
 * model number (PIXEL10A) but not into more letters, so "RM" doesn't match
 * "RMX" or "WARM". The earliest match wins, then the longest.
 */
export function findBrandInText(text: string, matcher: BrandMatcher): number | null {
  const hay = brandKey(text);
  let best: { id: number; at: number; length: number } | null = null;
  for (const { id, term } of matcher) {
    let from = 0;
    for (;;) {
      const at = hay.indexOf(term, from);
      if (at === -1) break;
      const startsWord = !alnum(hay[at - 1]);
      const endsWord = !alnum(term[term.length - 1]) || !letter(hay[at + term.length]);
      if (startsWord && endsWord) {
        if (!best || at < best.at || (at === best.at && term.length > best.length)) best = { id, at, length: term.length };
        break;
      }
      from = at + 1;
    }
  }
  return best?.id ?? null;
}
