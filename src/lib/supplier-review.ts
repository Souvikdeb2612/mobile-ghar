import type { SupplierVoucherItem } from "@/server/db/schema";

// Display the missing fields for legacy reviews too. Never infer quantities from IMEIs.
export function supplierReviewReason(issue: string | null, items: SupplierVoucherItem[]) {
  if (issue !== "Check item names, quantities and values in Tally.") return issue;
  if (!items.length || items.every((i) =>
    !i.name && i.quantity === null && i.amountPaise === null && i.ratePaise === null && !i.imeis.length)) {
    return "No stock details received. Check whether this is an accounting-only voucher or has stock under a ledger in Tally.";
  }
  const missing: string[] = [];
  if (items.some((i) => !i.name)) missing.push("item name");
  if (items.some((i) => !i.quantity)) missing.push("positive quantity");
  if (items.some((i) => i.amountPaise === null)) missing.push("item value");
  return missing.length ? "Check the " + missing.join(" and ") + " on each line in Tally." : issue;
}
