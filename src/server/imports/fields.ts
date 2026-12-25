/** The fields each import kind understands, with header names recognised automatically. */
import { normaliseHeader } from "@/lib/import-values";

export type ImportKind = "customers" | "emi_payments" | "vip_cards";

export type FieldDef = { key: string; label: string; group: string; required?: boolean; aliases: string[] };

export const IMPORT_KINDS: Record<ImportKind, { label: string; description: string }> = {
  customers: {
    label: "Customers and purchases (or a Tally sales register)",
    description:
      "One row per purchase (or per customer), such as the shop's sales sheet, or a TallyPrime sales register as exported. Customers are matched by mobile number, purchases by IMEI or bill number. EMI columns create or update the EMI plan. A Yes in a consent column records the customer's consent; a No or a blank changes nothing.",
  },
  // The key predates EMI details; it's stored on past imports, so it stays.
  emi_payments: {
    label: "EMI details and paid amounts",
    description:
      "Adds EMI details to finance purchases already in the app, or updates them and the amount paid so far. Each row is matched to a purchase by agreement number, IMEI, bill number or the customer's mobile number. Cash sales, and rows without EMI details yet, are skipped. A Yes in a consent column records the consent of the customer with the row's mobile number, even on a skipped row; a No or a blank changes nothing.",
  },
  vip_cards: {
    label: "VIP cards already given out",
    description:
      "The shop's VIP card sheet, one card per row. Each card is put on a bill already in the app, found by its bill number and the customer's mobile number or name, and keeps its issue date. Cards not given out yet are left out, and cards already in the app are skipped.",
  },
};

// Names for the EMI columns, including the shop's own sheet ("Monthly EMI (₹)",
// "EMI Tenure (Months)", "First EMI Due Date", "Advance EMI Count (Manual)").
const EMI_AMOUNT = ["emi", "emi amount", "emi amt", "monthly emi", "instalment", "installment"];
const TENURE = ["tenure", "no of emi", "no of emis", "number of emis", "emis", "tenure months", "months", "emi tenure", "emi tenure months"];
const FIRST_DUE = ["first emi date", "first due date", "first emi due date", "emi start date", "first emi", "emi start"];
const ADVANCE_EMIS = [
  "advance emi",
  "advance emis",
  "advance emi count",
  "advance emi count manual",
  "no of advance emi",
  "no of advance emis",
  "number of advance emis",
  "emis paid in advance",
];

// Consent columns, such as the shop's "EMI Reminder Consent" and "Offers Consent".
const REMINDER_CONSENT = ["emi reminder consent", "emi reminders consent", "reminder consent", "reminders consent", "whatsapp reminder consent", "reminder opt in", "reminders opt in"];
const OFFERS_CONSENT = ["offers consent", "offer consent", "offers opt in", "offer opt in", "whatsapp offers consent", "marketing consent", "promotional consent"];

export const IMPORT_FIELDS: Record<ImportKind, FieldDef[]> = {
  customers: [
    { key: "name", label: "Customer name", group: "Customer", required: true, aliases: ["name", "customer", "customer name", "party", "party name", "ledger", "ledger name", "buyer"] },
    { key: "mobile", label: "Mobile", group: "Customer", required: true, aliases: ["mobile", "mobile no", "mobile number", "phone", "phone no", "phone number", "contact", "contact no", "cell", "whatsapp"] },
    { key: "altMobile", label: "Alternate mobile", group: "Customer", aliases: ["alternate mobile", "alt mobile", "other mobile", "mobile 2", "phone 2", "alternate number"] },
    { key: "address", label: "Address", group: "Customer", aliases: ["address", "addr", "customer address"] },
    { key: "dob", label: "Date of birth", group: "Customer", aliases: ["dob", "date of birth", "birthday", "birth date"] },
    { key: "language", label: "Message language", group: "Customer", aliases: ["language", "lang", "message language"] },
    { key: "notes", label: "Notes", group: "Customer", aliases: ["notes", "note", "remarks", "remark"] },
    { key: "remindersOptIn", label: "EMI reminder consent", group: "Customer", aliases: REMINDER_CONSENT },
    { key: "offersOptIn", label: "Offers consent", group: "Customer", aliases: OFFERS_CONSENT },
    { key: "billNo", label: "Bill number", group: "Purchase", aliases: ["bill no", "bill", "bill number", "invoice", "invoice no", "invoice number", "voucher no", "vch no", "vch no."] },
    { key: "purchaseDate", label: "Purchase date", group: "Purchase", aliases: ["date", "bill date", "invoice date", "purchase date", "sale date"] },
    { key: "itemType", label: "Item type (phone or other)", group: "Purchase", aliases: ["item type", "type", "category"] },
    { key: "brand", label: "Brand", group: "Purchase", aliases: ["brand", "make", "company", "manufacturer"] },
    { key: "model", label: "Model", group: "Purchase", aliases: ["model", "phone model", "item", "item name", "product", "stock item", "model name"] },
    { key: "variant", label: "Variant (RAM/storage)", group: "Purchase", aliases: ["variant", "storage / variant", "ram/rom", "ram rom", "storage", "memory", "config"] },
    { key: "colour", label: "Colour", group: "Purchase", aliases: ["colour", "color"] },
    { key: "imei1", label: "IMEI 1", group: "Purchase", aliases: ["imei", "imei 1", "imei1", "imei no", "imei number", "imei no 1", "imei / serial"] },
    { key: "imei2", label: "IMEI 2", group: "Purchase", aliases: ["imei 2", "imei2", "imei no 2"] },
    { key: "amount", label: "Amount (₹, after discount)", group: "Purchase", aliases: ["amount", "bill amount", "net amount", "total", "total amount", "value", "price", "sale amount", "selling price", "sale price"] },
    { key: "paymentType", label: "Cash or finance", group: "Purchase", aliases: ["payment type", "payment", "mode", "payment mode", "cash finance", "sale type", "sales type"] },
    { key: "lender", label: "Finance company", group: "Purchase", aliases: ["lender", "finance", "financer", "financier", "finance company", "finance by"] },
    {
      key: "ledger",
      label: "Paid through (Tally ledger)",
      group: "Purchase",
      aliases: ["paid through", "tally ledger", "particulars", "ledger account"],
    },
    { key: "agreementNo", label: "Agreement or loan number", group: "EMI", aliases: ["agreement no", "agreement", "agreement number", "loan no", "loan number", "loan account", "loan id"] },
    { key: "downPayment", label: "Down payment (₹)", group: "EMI", aliases: ["down payment", "downpayment", "dp", "advance"] },
    { key: "emiAmount", label: "EMI amount (₹)", group: "EMI", aliases: EMI_AMOUNT },
    { key: "tenureMonths", label: "Number of EMIs", group: "EMI", aliases: TENURE },
    { key: "advanceEmis", label: "EMIs paid in advance", group: "EMI", aliases: ADVANCE_EMIS },
    { key: "firstDueDate", label: "First EMI date", group: "EMI", aliases: FIRST_DUE },
    { key: "paidAmount", label: "Amount paid so far (₹)", group: "EMI", aliases: ["paid", "amount paid", "paid amount", "emi paid", "total paid"] },
  ],
  emi_payments: [
    { key: "agreementNo", label: "Agreement or loan number", group: "Find the purchase by", aliases: ["agreement no", "agreement", "agreement number", "loan no", "loan number", "loan account", "loan account no", "loan id", "lan", "lan no"] },
    { key: "imei1", label: "IMEI", group: "Find the purchase by", aliases: ["imei", "imei 1", "imei1", "imei no", "imei number", "imei / serial", "serial no", "serial number"] },
    { key: "billNo", label: "Bill number", group: "Find the purchase by", aliases: ["bill no", "bill", "bill number", "invoice", "invoice no", "invoice number"] },
    { key: "mobile", label: "Customer's mobile", group: "Find the purchase by", aliases: ["mobile", "mobile no", "mobile number", "customer mobile", "phone", "phone no", "contact no"] },
    { key: "emiAmount", label: "EMI amount (₹)", group: "EMI details", aliases: [...EMI_AMOUNT, "instalment amount"] },
    { key: "tenureMonths", label: "Number of EMIs", group: "EMI details", aliases: TENURE },
    { key: "advanceEmis", label: "EMIs paid in advance", group: "EMI details", aliases: ADVANCE_EMIS },
    { key: "firstDueDate", label: "First EMI date", group: "EMI details", aliases: FIRST_DUE },
    { key: "downPayment", label: "Down payment (₹)", group: "EMI details", aliases: ["down payment", "downpayment", "dp", "advance"] },
    { key: "paidAmount", label: "Amount paid so far (₹)", group: "Paid amount", aliases: ["paid", "amount paid", "paid amount", "emi paid", "total paid"] },
    {
      key: "paymentType",
      label: "Cash or finance (cash sales are skipped)",
      group: "Other",
      // Only names that mean the sale's type: a lender's report may have "Payment Mode" for how an EMI was paid.
      aliases: ["sale type", "sales type", "cash finance", "cash or finance"],
    },
    { key: "remindersOptIn", label: "EMI reminder consent", group: "Consent", aliases: REMINDER_CONSENT },
    { key: "offersOptIn", label: "Offers consent", group: "Consent", aliases: OFFERS_CONSENT },
  ],
  // Names from the shop's sheet ("VIP Customers"): Card ID, First Bill No, Next Phone Price, Redeemed?…
  vip_cards: [
    { key: "cardNo", label: "Card number", group: "Card", required: true, aliases: ["card id", "card no", "vip card id", "vip card no", "vip card number", "member id"] },
    { key: "issueDate", label: "Issue date", group: "Card", required: true, aliases: ["issued on", "date of issue", "activation date", "date"] },
    { key: "name", label: "Customer name", group: "Customer and bill", required: true, aliases: ["name", "customer"] },
    { key: "mobile", label: "Mobile", group: "Customer and bill", required: true, aliases: ["mobile number", "mobile no", "phone", "phone number"] },
    { key: "billNo", label: "Bill the card was given with", group: "Customer and bill", required: true, aliases: ["first bill no", "first bill number", "bill no", "bill number"] },
    { key: "redeemed", label: "Redeemed (Yes or No)", group: "Cards already used", aliases: ["redeemed?", "redeemed"] },
    { key: "nextPrice", label: "Next phone's price, before the reward", group: "Cards already used", aliases: ["next phone price", "next phone price ₹"] },
    { key: "redeemBillNo", label: "Bill the card was used on", group: "Cards already used", aliases: ["redeem bill no", "redeem bill number", "redemption bill no"] },
    { key: "redeemDate", label: "Date used", group: "Cards already used", aliases: ["redeem date", "redeemed on", "redemption date"] },
  ],
};

/** The columns that say a VIP card was given out. A row with none of them is a card still in the box. */
export const GIVEN_OUT_FIELDS = ["name", "mobile", "billNo", "issueDate", "redeemBillNo"] as const;

/** The EMI import must set at least one of these. */
export const EMI_VALUE_FIELDS = ["paidAmount", "emiAmount", "tenureMonths", "advanceEmis", "firstDueDate", "downPayment"] as const;

/** Field → header, from the saved mapping where the header still exists, else by known names. */
export function autoMap(kind: ImportKind, headers: string[], saved: Record<string, string>): Record<string, string> {
  const byNormal = new Map(headers.map((h) => [normaliseHeader(h), h]));
  const used = new Set<string>();
  const mapping: Record<string, string> = {};
  for (const field of IMPORT_FIELDS[kind]) {
    const savedHeader = saved[field.key];
    if (savedHeader && headers.includes(savedHeader) && !used.has(savedHeader)) {
      mapping[field.key] = savedHeader;
      used.add(savedHeader);
      continue;
    }
    for (const alias of [field.label, ...field.aliases]) {
      const header = byNormal.get(normaliseHeader(alias));
      if (header && !used.has(header)) {
        mapping[field.key] = header;
        used.add(header);
        break;
      }
    }
  }
  return mapping;
}

export function mappingProblems(kind: ImportKind, mapping: Record<string, string>, headers: string[]): string[] {
  const problems: string[] = [];
  for (const field of IMPORT_FIELDS[kind]) {
    const header = mapping[field.key];
    if (field.required && !header) problems.push(`Choose the column for "${field.label}".`);
    if (header && !headers.includes(header)) problems.push(`Column "${header}" isn't in this file.`);
  }
  if (kind === "emi_payments") {
    if (!mapping.agreementNo && !mapping.billNo && !mapping.imei1 && !mapping.mobile) {
      problems.push("Choose at least one of agreement number, IMEI, bill number or mobile to find each purchase.");
    }
    if (!EMI_VALUE_FIELDS.some((k) => mapping[k])) {
      problems.push("Choose the column for the amount paid, or for the EMI details (EMI amount, number of EMIs and first EMI date).");
    }
  }
  const chosen = Object.values(mapping).filter(Boolean);
  if (new Set(chosen).size !== chosen.length) problems.push("Each column can only be used for one field.");
  return problems;
}
