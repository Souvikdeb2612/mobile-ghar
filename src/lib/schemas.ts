/**
 * Input rules shared by forms and imports (SPEC §3.2, §3.3, §6). Every value
 * arrives as text; these schemas clean it, check it and convert it (mobile to
 * E.164, rupees to paise, IMEI without spaces). Messages are written for shop
 * staff.
 */
import { z } from "zod";
import { isPlainDate, todayIST } from "./dates";
import { advancePaidPaise, emiTermsProblems, totalPayablePaise } from "./emi";
import { imeiProblem, normaliseImei } from "./imei";
import { parseRupeesToPaise } from "./money";
import { normaliseMobile } from "./phone";
import { cleanText, normaliseCode } from "./utils";

export const LANGUAGES = { en: "English", hi: "Hindi", bn: "Bengali", as: "Assamese" } as const;
export type Language = keyof typeof LANGUAGES;
export const LANGUAGE_CODES = Object.keys(LANGUAGES) as Language[];

const text = z.string().optional();

export const requiredText = (message: string, max = 200) =>
  text.transform((v, ctx) => {
    const t = cleanText(v);
    if (t === null) {
      ctx.addIssue({ code: "custom", message });
      return z.NEVER;
    }
    if (t.length > max) {
      ctx.addIssue({ code: "custom", message: `Use ${max} characters or fewer.` });
      return z.NEVER;
    }
    return t;
  });

export const optionalText = (max = 200) =>
  text.transform((v, ctx) => {
    const t = cleanText(v);
    if (t !== null && t.length > max) {
      ctx.addIssue({ code: "custom", message: `Use ${max} characters or fewer.` });
      return z.NEVER;
    }
    return t;
  });

/** Free text that keeps line breaks (address, notes). */
export const optionalMultiline = (max = 2000) =>
  text.transform((v, ctx) => {
    const t = (v ?? "").replace(/\r\n/g, "\n").trim();
    if (t.length > max) {
      ctx.addIssue({ code: "custom", message: `Use ${max} characters or fewer.` });
      return z.NEVER;
    }
    return t === "" ? null : t;
  });

export const MOBILE_MESSAGE = "Enter a 10-digit Indian mobile number, e.g. 90000 12345.";

export const mobileField = text.transform((v, ctx) => {
  const m = normaliseMobile(v ?? "");
  if (!m) {
    ctx.addIssue({ code: "custom", message: MOBILE_MESSAGE });
    return z.NEVER;
  }
  return m;
});

export const optionalMobileField = text.transform((v, ctx) => {
  if (cleanText(v) === null) return null;
  const m = normaliseMobile(v);
  if (!m) {
    ctx.addIssue({ code: "custom", message: MOBILE_MESSAGE });
    return z.NEVER;
  }
  return m;
});

export const requiredCode = (message: string, max = 40) =>
  text.transform((v, ctx) => {
    const c = normaliseCode(v);
    if (c === null) {
      ctx.addIssue({ code: "custom", message });
      return z.NEVER;
    }
    if (c.length > max) {
      ctx.addIssue({ code: "custom", message: `Use ${max} characters or fewer.` });
      return z.NEVER;
    }
    return c;
  });

export const dateField = (message: string, opts: { notFuture?: boolean } = {}) =>
  text.transform((v, ctx) => {
    const t = cleanText(v);
    if (t === null) {
      ctx.addIssue({ code: "custom", message });
      return z.NEVER;
    }
    if (!isPlainDate(t)) {
      ctx.addIssue({ code: "custom", message: "Enter a valid date." });
      return z.NEVER;
    }
    if (opts.notFuture && t > todayIST()) {
      ctx.addIssue({ code: "custom", message: "The date can't be in the future." });
      return z.NEVER;
    }
    return t;
  });

export const optionalDateField = (opts: { notFuture?: boolean } = {}) =>
  text.transform((v, ctx) => {
    const t = cleanText(v);
    if (t === null) return null;
    if (!isPlainDate(t)) {
      ctx.addIssue({ code: "custom", message: "Enter a valid date." });
      return z.NEVER;
    }
    if (opts.notFuture && t > todayIST()) {
      ctx.addIssue({ code: "custom", message: "The date can't be in the future." });
      return z.NEVER;
    }
    return t;
  });

export const rupeesField = (message: string) =>
  text.transform((v, ctx) => {
    if (cleanText(v) === null) {
      ctx.addIssue({ code: "custom", message });
      return z.NEVER;
    }
    const p = parseRupeesToPaise(v);
    if (p === null) {
      ctx.addIssue({ code: "custom", message: "Enter an amount in rupees, e.g. 14999 or 14,999.50." });
      return z.NEVER;
    }
    if (p > 1_00_00_000_00) {
      ctx.addIssue({ code: "custom", message: "That amount looks too large." });
      return z.NEVER;
    }
    return p;
  });

export const optionalRupeesField = text.transform((v, ctx) => {
  if (cleanText(v) === null) return null;
  const p = parseRupeesToPaise(v);
  if (p === null) {
    ctx.addIssue({ code: "custom", message: "Enter an amount in rupees, e.g. 14999 or 14,999.50." });
    return z.NEVER;
  }
  return p;
});

export const optionalIntField = (min: number, max: number, message: string) =>
  text.transform((v, ctx) => {
    const t = cleanText(v);
    if (t === null) return null;
    if (!/^\d+$/.test(t) || Number(t) < min || Number(t) > max) {
      ctx.addIssue({ code: "custom", message });
      return z.NEVER;
    }
    return Number(t);
  });

export const optionalIdField = text.transform((v) => {
  const t = cleanText(v);
  return t !== null && /^\d+$/.test(t) ? Number(t) : null;
});

export const checkboxField = text.transform((v) => v === "on" || v === "true" || v === "1");

export const optionalImeiField = text.transform((v, ctx) => {
  if (cleanText(v) === null) return null;
  const problem = imeiProblem(v);
  if (problem) {
    ctx.addIssue({ code: "custom", message: problem });
    return z.NEVER;
  }
  return normaliseImei(v);
});

export const languageField = text.transform((v, ctx) => {
  const t = cleanText(v) ?? "en";
  if (!(t in LANGUAGES)) {
    ctx.addIssue({ code: "custom", message: "Choose English, Hindi, Bengali or Assamese." });
    return z.NEVER;
  }
  return t as Language;
});

// ---------------------------------------------------------------------------

export const customerSchema = z
  .object({
    name: requiredText("Enter the customer's name.", 120),
    mobile: mobileField,
    altMobile: optionalMobileField,
    address: optionalMultiline(500),
    dob: optionalDateField({ notFuture: true }),
    language: languageField,
    notes: optionalMultiline(2000),
    remindersOptIn: checkboxField,
    remindersOptInSource: optionalText(100),
    offersOptIn: checkboxField,
    offersOptInSource: optionalText(100),
    optOut: checkboxField,
    optOutReason: optionalText(200),
    // What the edit form showed when it was opened ("1" or "0"), so saving an
    // old form doesn't undo an opt-out or opt-in that arrived meanwhile.
    baselineOptOut: z.enum(["0", "1"]).optional(),
    baselineRemindersOptIn: z.enum(["0", "1"]).optional(),
    baselineOffersOptIn: z.enum(["0", "1"]).optional(),
  })
  .superRefine((v, ctx) => {
    if (v.altMobile && v.altMobile === v.mobile) {
      ctx.addIssue({ code: "custom", path: ["altMobile"], message: "This is the same as the main mobile number." });
    }
    if (v.remindersOptIn && !v.remindersOptInSource) {
      ctx.addIssue({
        code: "custom",
        path: ["remindersOptInSource"],
        message: "Say how the customer agreed, e.g. signed at counter.",
      });
    }
    if (v.offersOptIn && !v.offersOptInSource) {
      ctx.addIssue({
        code: "custom",
        path: ["offersOptInSource"],
        message: "Say how the customer agreed, e.g. signed at counter.",
      });
    }
  });

export type CustomerInput = z.output<typeof customerSchema>;

export const purchaseSchema = z
  .object({
    billNo: requiredCode("Enter the bill number from Tally.", 40),
    purchaseDate: dateField("Enter the purchase date.", { notFuture: true }),
    isPhone: checkboxField,
    brandId: optionalIdField,
    model: optionalText(80),
    variant: optionalText(20),
    colour: optionalText(40),
    imei1: optionalImeiField,
    imei2: optionalImeiField,
    amount: rupeesField("Enter the bill amount."),
    paymentType: z.enum(["cash", "finance"], { error: "Choose cash or finance." }),
    lenderId: optionalIdField,
    agreementNo: optionalText(60),
    downPayment: optionalRupeesField,
    emiAmount: optionalRupeesField,
    tenureMonths: optionalIntField(1, 120, "Enter the number of EMIs (1 to 120)."),
    advanceEmis: optionalIntField(0, 119, "Enter how many EMIs were paid in advance, or leave it empty."),
    firstDueDate: optionalDateField(),
    paidAmount: optionalRupeesField,
  })
  .superRefine((v, ctx) => {
    if (v.isPhone && !v.imei1) {
      ctx.addIssue({ code: "custom", path: ["imei1"], message: "IMEI 1 is required for phones." });
    }
    if (v.imei2 && !v.imei1) {
      ctx.addIssue({ code: "custom", path: ["imei1"], message: "Enter IMEI 1 before IMEI 2." });
    }
    if (v.imei1 && v.imei2 && v.imei1 === v.imei2) {
      ctx.addIssue({ code: "custom", path: ["imei2"], message: "IMEI 2 must be different from IMEI 1." });
    }
    if (v.paymentType === "finance") {
      if (!v.lenderId) ctx.addIssue({ code: "custom", path: ["lenderId"], message: "Choose the finance company." });
      if (v.emiAmount === null || v.emiAmount <= 0)
        ctx.addIssue({ code: "custom", path: ["emiAmount"], message: "Enter the EMI amount." });
      if (v.tenureMonths === null)
        ctx.addIssue({ code: "custom", path: ["tenureMonths"], message: "Enter the number of EMIs." });
      if (v.firstDueDate === null)
        ctx.addIssue({ code: "custom", path: ["firstDueDate"], message: "Enter the first EMI date." });
      else if (v.firstDueDate < v.purchaseDate)
        ctx.addIssue({
          code: "custom",
          path: ["firstDueDate"],
          message: "The first EMI date can't be before the purchase date.",
        });
      if (v.tenureMonths !== null && (v.advanceEmis ?? 0) >= v.tenureMonths) {
        ctx.addIssue({
          code: "custom",
          path: ["advanceEmis"],
          message: "EMIs paid in advance must be fewer than the number of EMIs, which includes them.",
        });
      }
      if (v.emiAmount && v.tenureMonths && (v.paidAmount ?? 0) > totalPayablePaise({ emiAmountPaise: v.emiAmount, tenureMonths: v.tenureMonths })) {
        ctx.addIssue({
          code: "custom",
          path: ["paidAmount"],
          message: "Amount paid can't be more than EMI amount × number of EMIs.",
        });
      }
      if (v.emiAmount && v.paidAmount !== null && v.paidAmount < advancePaidPaise({ emiAmountPaise: v.emiAmount, advanceEmis: v.advanceEmis ?? 0 })) {
        ctx.addIssue({
          code: "custom",
          path: ["paidAmount"],
          message: "Amount paid must include the EMIs paid in advance. Leave it empty to count just those.",
        });
      }
    }
  });

export type PurchaseInput = z.output<typeof purchaseSchema>;

export function emiTermsFromPurchase(v: PurchaseInput) {
  if (v.paymentType !== "finance" || !v.lenderId || !v.emiAmount || !v.tenureMonths || !v.firstDueDate) return null;
  const terms = {
    lenderId: v.lenderId,
    agreementNo: v.agreementNo,
    downPaymentPaise: v.downPayment,
    emiAmountPaise: v.emiAmount,
    tenureMonths: v.tenureMonths,
    advanceEmis: v.advanceEmis ?? 0,
    firstDueDate: v.firstDueDate,
    // Left empty, the amount paid is the advance EMIs (none for most sales).
    paidAmountPaise: v.paidAmount ?? advancePaidPaise({ emiAmountPaise: v.emiAmount, advanceEmis: v.advanceEmis ?? 0 }),
  };
  return emiTermsProblems(terms).length === 0 ? terms : null;
}
