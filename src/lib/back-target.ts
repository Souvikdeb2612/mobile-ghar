/**
 * Works out where an in-page "back" link should go, from the tab's own
 * history. Plain functions so they can be unit tested without a browser.
 */

export type HistoryEntry = { url: string; index: number };

/**
 * Pages a back link should step over: the sign-in page and the add and edit
 * forms. Saving one replaces it in history, but an abandoned one stays.
 */
const SKIPPED = [/^\/sign-in(\/|$)/, /\/(new|edit)$/];

/**
 * The nearest earlier entry worth going back to: same origin, not a form or
 * the sign-in page, and not another view of the current page (for example
 * the same customer with `?saved=1` after a save).
 */
export function findBackEntry(entries: HistoryEntry[], currentIndex: number, currentUrl: string): HistoryEntry | null {
  const current = new URL(currentUrl);
  for (let i = currentIndex - 1; i >= 0; i--) {
    const entry = entries.find((e) => e.index === i);
    if (!entry) return null;
    let url: URL;
    try {
      url = new URL(entry.url);
    } catch {
      return null;
    }
    if (url.origin !== current.origin) return null;
    if (url.pathname === current.pathname) continue;
    if (SKIPPED.some((re) => re.test(url.pathname))) continue;
    return entry;
  }
  return null;
}

const LABELS: Array<[RegExp, string]> = [
  [/^\/$/, "Dashboard"],
  [/^\/search$/, "Search results"],
  [/^\/customers$/, "Customers"],
  [/^\/customers\/[^/]+$/, "Customer"],
  [/^\/emis$/, "EMIs"],
  [/^\/emis\/[^/]+$/, "EMI plan"],
  [/^\/rewards$/, "Rewards"],
  [/^\/rewards\/issue$/, "Issue VIP card"],
  [/^\/rewards\/redeem$/, "Redeem voucher"],
  [/^\/rewards\/[^/]+$/, "Voucher"],
  [/^\/messages$/, "Messages"],
  [/^\/messages\/offers$/, "Offers"],
  [/^\/messages\/offers\/[^/]+$/, "Offer"],
  [/^\/reports$/, "Business reports"],
  [/^\/reports\/sales\/[^/]+$/, "Sale"],
  [/^\/reports\/purchases\/[^/]+$/, "Purchase"],
  [/^\/activity$/, "Activity"],
  [/^\/imports$/, "Imports"],
  [/^\/imports\/tally$/, "Tally sync"],
  [/^\/imports\/[^/]+$/, "Import"],
  [/^\/settings$/, "Settings"],
  [/^\/settings\/users$/, "Users"],
  [/^\/settings\/lists$/, "Lenders and brands"],
  [/^\/settings\/templates$/, "Templates"],
  [/^\/settings\/templates\/[^/]+$/, "Template"],
];

/**
 * The label for going back to `url`. When it's the page the link would go to
 * anyway, keep that link's own label, which can name the customer.
 */
export function backLabel(url: string, fallback: { href: string; label: string }): string {
  const target = new URL(url);
  const fallbackUrl = new URL(fallback.href, target.origin);
  if (fallbackUrl.pathname === target.pathname) return fallback.label;
  return LABELS.find(([re]) => re.test(target.pathname))?.[1] ?? "Back";
}
