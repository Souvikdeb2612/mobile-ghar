/**
 * WhatsApp template helpers: placeholders, previews and the check that keeps
 * promotional wording out of utility (EMI reminder) templates.
 */
import type { TemplateVariable, TemplateVariableSource } from "@/server/db/schema";

export const VARIABLE_SOURCES: Record<TemplateVariableSource, string> = {
  customer_name: "Customer name",
  phone_model: "Phone model",
  emi_amount: "EMI amount",
  due_date: "Due date",
  lender: "Lender",
  text: "Text typed when sending an offer",
};

export const REMINDER_SOURCES: TemplateVariableSource[] = [
  "customer_name",
  "phone_model",
  "emi_amount",
  "due_date",
  "lender",
];

export const OFFER_SOURCES: TemplateVariableSource[] = ["customer_name", "phone_model", "text"];

/** Placeholder numbers used in a template body, e.g. "Hi {{1}}" → [1]. */
export function placeholders(body: string): number[] {
  const found = new Set<number>();
  for (const m of body.matchAll(/\{\{\s*(\d+)\s*\}\}/g)) found.add(Number(m[1]));
  return [...found].sort((a, b) => a - b);
}

/** Problems with a template's placeholders and variable list. */
export function templateProblems(
  body: string,
  variables: TemplateVariable[],
  category: "utility" | "marketing",
): string[] {
  const problems: string[] = [];
  const nums = placeholders(body);
  nums.forEach((n, i) => {
    if (n !== i + 1) problems.push(`Placeholders must be numbered {{1}}, {{2}} and so on without gaps.`);
  });
  if (nums.length !== variables.length) {
    problems.push(
      `The body has ${nums.length} placeholder${nums.length === 1 ? "" : "s"} but ${variables.length} variable${variables.length === 1 ? " is" : "s are"} set.`,
    );
  }
  const allowed = category === "utility" ? REMINDER_SOURCES : OFFER_SOURCES;
  for (const v of variables) {
    if (!allowed.includes(v.source)) {
      problems.push(`"${VARIABLE_SOURCES[v.source]}" can't be used in a ${category === "utility" ? "reminder" : "offer"} template.`);
    }
  }
  if (category === "utility") {
    const words = promotionalWords(body);
    if (words.length > 0) {
      problems.push(
        `Reminder templates must not contain promotional wording (found: ${words.join(", ")}). Meta bills mixed templates as marketing.`,
      );
    }
  }
  return [...new Set(problems)];
}

const PROMOTIONAL_PATTERNS: Array<[RegExp, string]> = [
  [/\boffers?\b/i, "offer"],
  [/\bdiscounts?\b/i, "discount"],
  [/\bsale\b/i, "sale"],
  [/\bcashback\b/i, "cashback"],
  [/\bfree\b/i, "free"],
  [/\bdeals?\b/i, "deal"],
  [/\d+\s*%\s*off\b/i, "% off"],
  [/\bexchange bonus\b/i, "exchange bonus"],
  [/\bnew (launch|arrival|model)s?\b/i, "new launch"],
  [/\bbuy now\b/i, "buy now"],
  [/\bvoucher\b/i, "voucher"],
];

export function promotionalWords(body: string): string[] {
  return PROMOTIONAL_PATTERNS.filter(([re]) => re.test(body)).map(([, word]) => word);
}

/** WhatsApp rejects parameters with new lines, tabs or more than four spaces in a row. */
export function cleanParam(value: string): string {
  return value.replace(/[\r\n\t]+/g, " ").replace(/ {2,}/g, " ").trim() || "-";
}

export function renderTemplate(body: string, values: string[]): string {
  return body.replace(/\{\{\s*(\d+)\s*\}\}/g, (whole, n: string) => values[Number(n) - 1] ?? whole);
}
