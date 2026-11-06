/**
 * Turns spreadsheet rows into customers, purchases and EMI plans (SPEC §3.8).
 *
 * Each row is checked against what is already in the database (loaded in bulk
 * up front) and against earlier rows in the same file, and becomes a list of
 * operations. The dry run applies those operations to the in-memory state
 * only; the import writes them, one savepoint per row, so a bad row fails on
 * its own. Re-importing the same file updates records instead of duplicating
 * them: customers match on mobile, purchases on IMEI (or bill number for items
 * without one), plans on their purchase.
 */
import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { formatImei, imeiProblem, normaliseImei } from "@/lib/imei";
import { cellText, parseFlexibleDate, parseItemType, parseLanguage, parsePaymentType, type Cell } from "@/lib/import-values";
import { parseRupeesToPaise } from "@/lib/money";
import { normaliseMobile } from "@/lib/phone";
import { LANGUAGES, type Language } from "@/lib/schemas";
import { cleanText, normaliseCode } from "@/lib/utils";
import { emiTermsProblems, totalPayablePaise } from "@/lib/emi";
import { todayIST } from "@/lib/dates";
import type { Actor } from "../actor";
import { audit, diff, snapshot } from "../audit";
import type { Db, DbOrTx } from "../db";
import {
  brands,
  customers,
  emiPlans,
  lenders,
  purchaseImeis,
  purchases,
  type ImportCounts,
  type ImportReportRow,
  type ImportRowOutcome,
} from "../db/schema";
import { friendlyDbError, UserError } from "../errors";
import { errorMessage, log } from "../log";
import { planAuditView, statusAfterChange } from "../services/emis";
import { linkInboundEvents, withInboundConsent } from "../services/customers";
import { purchaseAuditView } from "../services/purchases";
import type { ImportKind } from "./fields";
import { sheetRowNumber } from "./parse";

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

type CustomerState = {
  id: number;
  name: string;
  mobile: string;
  altMobile: string | null;
  address: string | null;
  dob: string | null;
  vipCardNo: string | null;
  language: Language;
  notes: string | null;
  archived: boolean;
};

type PurchaseState = {
  id: number;
  customerId: number;
  billNo: string;
  purchaseDate: string;
  brandId: number | null;
  model: string | null;
  variant: string | null;
  colour: string | null;
  isPhone: boolean;
  imei1: string | null;
  imei2: string | null;
  amountPaise: number;
  paymentType: "cash" | "finance";
  lenderId: number | null;
  archived: boolean;
};

type PlanState = {
  id: number;
  purchaseId: number;
  lenderId: number;
  agreementNo: string | null;
  downPaymentPaise: number | null;
  emiAmountPaise: number;
  tenureMonths: number;
  firstDueDate: string;
  paidAmountPaise: number;
  status: "active" | "closed";
  closeReason: string | null;
  closedAt: Date | null;
  closedBy: string | null;
  nextDueDate: string | null;
  archived: boolean;
};

type State = {
  customersByMobile: Map<string, CustomerState>;
  customerById: Map<number, CustomerState>;
  vipOwner: Map<string, number>;
  purchaseByImei: Map<string, PurchaseState>;
  purchasesByCustomer: Map<number, PurchaseState[]>;
  planByPurchase: Map<number, PlanState>;
  planById: Map<number, PlanState>;
  purchaseById: Map<number, PurchaseState>;
  plansByAgreement: Map<string, PlanState[]>;
  financePurchasesByBill: Map<string, PurchaseState[]>;
  brandByName: Map<string, number>;
  lenderByName: Map<string, number>;
  imeiRow: Map<string, { row: number; billNo: string }>;
  nextVirtualId: number;
};

const chunk = <T>(list: T[], size = 1000): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
};

const listKey = (name: string) => name.toLowerCase().replace(/\s+/g, " ").trim();

async function loadState(db: DbOrTx, rows: Array<Record<string, Cell>>): Promise<State> {
  const mobiles = new Set<string>();
  const imeis = new Set<string>();
  const vips = new Set<string>();
  const agreements = new Set<string>();
  const bills = new Set<string>();
  for (const r of rows) {
    const m = normaliseMobile(r.mobile);
    if (m) mobiles.add(m);
    for (const k of ["imei1", "imei2"]) {
      const i = normaliseImei(r[k]);
      if (/^\d{15}$/.test(i)) imeis.add(i);
    }
    const v = normaliseCode(r.vipCardNo);
    if (v) vips.add(v);
    const a = cleanText(r.agreementNo);
    if (a) agreements.add(a);
    const b = normaliseCode(r.billNo);
    if (b) bills.add(b);
  }

  const state: State = {
    customersByMobile: new Map(),
    customerById: new Map(),
    vipOwner: new Map(),
    purchaseByImei: new Map(),
    purchasesByCustomer: new Map(),
    planByPurchase: new Map(),
    planById: new Map(),
    purchaseById: new Map(),
    plansByAgreement: new Map(),
    financePurchasesByBill: new Map(),
    brandByName: new Map((await db.select().from(brands)).map((b) => [listKey(b.name), b.id])),
    lenderByName: new Map((await db.select().from(lenders)).map((l) => [listKey(l.name), l.id])),
    imeiRow: new Map(),
    nextVirtualId: -1,
  };

  const addCustomer = (c: typeof customers.$inferSelect) => {
    const s: CustomerState = {
      id: c.id,
      name: c.name,
      mobile: c.mobile,
      altMobile: c.altMobile,
      address: c.address,
      dob: c.dob,
      vipCardNo: c.vipCardNo,
      language: c.language,
      notes: c.notes,
      archived: Boolean(c.archivedAt),
    };
    state.customersByMobile.set(c.mobile, s);
    state.customerById.set(c.id, s);
  };
  for (const part of chunk([...mobiles])) {
    for (const c of await db.select().from(customers).where(inArray(customers.mobile, part))) addCustomer(c);
  }
  for (const part of chunk([...vips])) {
    for (const c of await db.select({ id: customers.id, vip: customers.vipCardNo }).from(customers).where(inArray(customers.vipCardNo, part))) {
      state.vipOwner.set(c.vip!, c.id);
    }
  }

  const purchaseIds = new Set<number>();
  const addPurchase = (p: typeof purchases.$inferSelect) => {
    if (purchaseIds.has(p.id)) return;
    purchaseIds.add(p.id);
    const s: PurchaseState = {
      id: p.id,
      customerId: p.customerId,
      billNo: p.billNo,
      purchaseDate: p.purchaseDate,
      brandId: p.brandId,
      model: p.model,
      variant: p.variant,
      colour: p.colour,
      isPhone: p.isPhone,
      imei1: p.imei1,
      imei2: p.imei2,
      amountPaise: p.amountPaise,
      paymentType: p.paymentType,
      lenderId: p.lenderId,
      archived: Boolean(p.archivedAt),
    };
    if (s.imei1) state.purchaseByImei.set(s.imei1, s);
    if (s.imei2) state.purchaseByImei.set(s.imei2, s);
    state.purchaseById.set(s.id, s);
    state.purchasesByCustomer.set(s.customerId, [...(state.purchasesByCustomer.get(s.customerId) ?? []), s]);
    if (s.paymentType === "finance") {
      state.financePurchasesByBill.set(s.billNo, [...(state.financePurchasesByBill.get(s.billNo) ?? []), s]);
    }
  };
  for (const part of chunk([...imeis])) {
    const rowsByImei = await db
      .select({ purchase: purchases })
      .from(purchaseImeis)
      .innerJoin(purchases, eq(purchases.id, purchaseImeis.purchaseId))
      .where(inArray(purchaseImeis.imei, part));
    rowsByImei.forEach((r) => addPurchase(r.purchase));
  }
  for (const part of chunk([...state.customerById.keys()])) {
    (await db.select().from(purchases).where(inArray(purchases.customerId, part))).forEach(addPurchase);
  }
  for (const part of chunk([...bills])) {
    (await db.select().from(purchases).where(and(inArray(purchases.billNo, part), eq(purchases.paymentType, "finance")))).forEach(addPurchase);
  }

  const addPlan = (p: typeof emiPlans.$inferSelect) => {
    if (state.planByPurchase.has(p.purchaseId)) return;
    const s: PlanState = {
      id: p.id,
      purchaseId: p.purchaseId,
      lenderId: p.lenderId,
      agreementNo: p.agreementNo,
      downPaymentPaise: p.downPaymentPaise,
      emiAmountPaise: p.emiAmountPaise,
      tenureMonths: p.tenureMonths,
      firstDueDate: p.firstDueDate,
      paidAmountPaise: p.paidAmountPaise,
      status: p.status,
      closeReason: p.closeReason,
      closedAt: p.closedAt,
      closedBy: p.closedBy,
      nextDueDate: p.nextDueDate,
      archived: Boolean(p.archivedAt),
    };
    state.planByPurchase.set(p.purchaseId, s);
    state.planById.set(s.id, s);
    if (s.agreementNo) state.plansByAgreement.set(s.agreementNo, [...(state.plansByAgreement.get(s.agreementNo) ?? []), s]);
  };
  for (const part of chunk([...purchaseIds])) {
    (await db.select().from(emiPlans).where(inArray(emiPlans.purchaseId, part))).forEach(addPlan);
  }
  for (const part of chunk([...agreements])) {
    const found = await db.select().from(emiPlans).where(and(inArray(emiPlans.agreementNo, part), isNotNull(emiPlans.agreementNo)));
    for (const p of found) {
      addPlan(p);
      if (!purchaseIds.has(p.purchaseId)) {
        const [purchase] = await db.select().from(purchases).where(eq(purchases.id, p.purchaseId));
        if (purchase) addPurchase(purchase);
      }
    }
  }
  return state;
}

// ---------------------------------------------------------------------------
// Operations
// ---------------------------------------------------------------------------

type CustomerValues = Omit<CustomerState, "id" | "archived">;
type PurchaseValues = Omit<PurchaseState, "id" | "customerId" | "archived">;
type PlanTerms = Omit<PlanState, "id" | "purchaseId" | "status" | "closeReason" | "closedAt" | "closedBy" | "nextDueDate" | "archived">;

type Op =
  | { type: "createCustomer"; values: CustomerValues }
  | { type: "updateCustomer"; id: number; changes: Partial<CustomerValues> }
  | { type: "createPurchase"; values: PurchaseValues }
  | { type: "updatePurchase"; id: number; changes: Partial<PurchaseValues> }
  | { type: "createPlan"; terms: PlanTerms }
  | { type: "updatePlan"; planId: number; terms: PlanTerms };

type RowPlan = { ops: Op[]; outcome: ImportRowOutcome; reasons: string[] };

/** Ids assigned while running a row's operations, in order. */
type RunContext = { customerId: number | null; purchaseId: number | null };

interface Writer {
  createCustomer(values: CustomerValues): Promise<number>;
  updateCustomer(id: number, changes: Partial<CustomerValues>, before: CustomerState): Promise<void>;
  createPurchase(customerId: number, values: PurchaseValues): Promise<number>;
  updatePurchase(id: number, changes: Partial<PurchaseValues>, before: PurchaseState): Promise<void>;
  createPlan(purchaseId: number, customerId: number, terms: PlanTerms): Promise<number>;
  updatePlan(plan: PlanState, customerId: number | null, terms: PlanTerms): Promise<void>;
}

function changedFields<T extends Record<string, unknown>>(current: T, next: Partial<T>, caseInsensitive: Array<keyof T> = []): Partial<T> {
  const out: Partial<T> = {};
  for (const key of Object.keys(next) as Array<keyof T>) {
    const value = next[key];
    if (value === undefined || value === null) continue; // never blank out existing data
    const cur = current[key];
    const same =
      caseInsensitive.includes(key) && typeof cur === "string" && typeof value === "string"
        ? cur.toLowerCase() === value.toLowerCase()
        : cur === value;
    if (!same) out[key] = value;
  }
  return out;
}

const present = (r: Record<string, Cell>, key: string) => cellText(r[key] ?? null) !== "";

function money(r: Record<string, Cell>, key: string, label: string, errors: string[]): number | null {
  if (!present(r, key)) return null;
  const p = parseRupeesToPaise(r[key] ?? null);
  if (p === null) errors.push(`${label} "${cellText(r[key] ?? null)}" isn't an amount in rupees.`);
  return p;
}

function planCustomerRow(r: Record<string, Cell>, state: State): RowPlan {
  const errors: string[] = [];
  const notes: string[] = [];
  const ops: Op[] = [];

  if (Object.values(r).every((c) => cellText(c) === "")) return { ops, outcome: "skipped", reasons: ["Blank row."] };

  // --- Customer ---
  const name = cleanText(r.name);
  if (!name) errors.push("Customer name is missing.");
  const mobile = normaliseMobile(r.mobile);
  if (!mobile) errors.push(present(r, "mobile") ? `Mobile "${cellText(r.mobile ?? null)}" isn't a valid Indian mobile number.` : "Mobile is missing.");
  const altMobile = present(r, "altMobile") ? normaliseMobile(r.altMobile) : null;
  if (present(r, "altMobile") && !altMobile) errors.push(`Alternate mobile "${cellText(r.altMobile ?? null)}" isn't valid.`);
  const dob = present(r, "dob") ? parseFlexibleDate(r.dob ?? null) : null;
  if (present(r, "dob") && !dob) errors.push(`Date of birth "${cellText(r.dob ?? null)}" isn't a date.`);
  const language = present(r, "language") ? parseLanguage(r.language ?? null) : null;
  if (present(r, "language") && !language) errors.push(`Language "${cellText(r.language ?? null)}" should be ${Object.values(LANGUAGES).join(", ")}.`);
  const vipCardNo = normaliseCode(r.vipCardNo);

  const existing = mobile ? state.customersByMobile.get(mobile) : undefined;
  if (existing?.archived) errors.push("This customer's record is archived. Restore it before importing.");
  if (vipCardNo) {
    const owner = state.vipOwner.get(vipCardNo);
    if (owner !== undefined && owner !== existing?.id) errors.push(`VIP card ${vipCardNo} belongs to another customer.`);
  }

  const customerValues: CustomerValues = {
    name: name ?? "",
    mobile: mobile ?? "",
    altMobile,
    address: cleanText(r.address),
    dob,
    vipCardNo,
    language: language ?? existing?.language ?? "en",
    notes: cleanText(r.notes),
  };

  // --- Purchase ---
  const purchaseFields = ["purchaseDate", "brand", "model", "variant", "colour", "imei1", "imei2", "amount", "paymentType", "lender"];
  const hasPurchase = present(r, "billNo") || purchaseFields.some((f) => present(r, f));
  let purchaseValues: PurchaseValues | null = null;
  let matchedPurchase: PurchaseState | undefined;
  if (hasPurchase) {
    const billNo = normaliseCode(r.billNo);
    if (!billNo) errors.push("Bill number is missing.");
    const purchaseDate = parseFlexibleDate(r.purchaseDate ?? null);
    if (!purchaseDate) errors.push(present(r, "purchaseDate") ? `Purchase date "${cellText(r.purchaseDate ?? null)}" isn't a date.` : "Purchase date is missing.");
    else if (purchaseDate > todayIST()) errors.push("Purchase date is in the future.");

    let brandId: number | null = null;
    if (present(r, "brand")) {
      brandId = state.brandByName.get(listKey(cellText(r.brand ?? null))) ?? null;
      if (brandId === null) errors.push(`Brand "${cellText(r.brand ?? null)}" isn't in the brand list. Add it in Settings → Brands first.`);
    }
    const imeiCells = (["imei1", "imei2"] as const).map((k) => {
      if (!present(r, k)) return null;
      const problem = imeiProblem(r[k]);
      if (problem) {
        errors.push(k === "imei2" ? `IMEI 2: ${problem}` : problem);
        return null;
      }
      return normaliseImei(r[k]);
    });
    const [imei1, imei2] = imeiCells;
    if (imei1 && imei2 && imei1 === imei2) errors.push("IMEI 2 is the same as IMEI 1.");
    const itemType = present(r, "itemType") ? parseItemType(r.itemType ?? null) : null;
    const isPhone = itemType ? itemType === "phone" : Boolean(imei1);
    if (isPhone && !imei1 && !errors.some((e) => e.startsWith("IMEI"))) errors.push("IMEI is missing for a phone.");

    const amountPaise = money(r, "amount", "Amount", errors);
    if (amountPaise === null && !present(r, "amount")) errors.push("Amount is missing.");

    let lenderId: number | null = null;
    if (present(r, "lender")) {
      lenderId = state.lenderByName.get(listKey(cellText(r.lender ?? null))) ?? null;
      if (lenderId === null) errors.push(`Finance company "${cellText(r.lender ?? null)}" isn't in the lender list. Add it in Settings → Lenders first.`);
    }
    let paymentType: "cash" | "finance" = lenderId ? "finance" : "cash";
    if (present(r, "paymentType")) {
      const parsed = parsePaymentType(r.paymentType ?? null);
      if (!parsed) errors.push(`Payment type "${cellText(r.paymentType ?? null)}" should be cash or finance.`);
      else paymentType = parsed;
    }
    if (paymentType === "finance" && !lenderId && !present(r, "lender")) errors.push("Finance company is missing for a finance purchase.");

    // Match an existing purchase.
    for (const imei of [imei1, imei2]) {
      if (!imei) continue;
      const seen = state.imeiRow.get(imei);
      if (seen && seen.billNo !== billNo) errors.push(`IMEI ${formatImei(imei)} is also on row ${seen.row} of this file, for bill ${seen.billNo}.`);
      const owner = state.purchaseByImei.get(imei);
      if (!owner) continue;
      if (owner.customerId !== existing?.id) {
        errors.push(`IMEI ${formatImei(imei)} is already recorded for another customer (bill ${owner.billNo}).`);
      } else if (owner.billNo !== billNo) {
        errors.push(`IMEI ${formatImei(imei)} is already recorded on bill ${owner.billNo}.`);
      } else if (matchedPurchase && matchedPurchase.id !== owner.id) {
        errors.push("IMEI 1 and IMEI 2 belong to different purchases.");
      } else {
        matchedPurchase = owner;
      }
    }
    if (!matchedPurchase && !imei1 && existing && billNo) {
      const model = cleanText(r.model)?.toLowerCase() ?? null;
      matchedPurchase = (state.purchasesByCustomer.get(existing.id) ?? []).find(
        (p) => p.billNo === billNo && !p.imei1 && (p.model?.toLowerCase() ?? null) === model,
      );
    }
    if (matchedPurchase?.archived) errors.push(`Bill ${matchedPurchase.billNo} is archived. Restore it before importing.`);
    if (matchedPurchase && paymentType === "cash" && state.planByPurchase.has(matchedPurchase.id)) {
      errors.push(`Bill ${matchedPurchase.billNo} has an EMI plan, so it can't be changed to cash.`);
    }

    if (billNo && purchaseDate && amountPaise !== null) {
      purchaseValues = {
        billNo,
        purchaseDate,
        brandId,
        model: cleanText(r.model),
        variant: cleanText(r.variant),
        colour: cleanText(r.colour),
        isPhone,
        imei1: imei1 ?? null,
        imei2: imei2 ?? null,
        amountPaise,
        paymentType,
        lenderId: paymentType === "finance" ? lenderId : null,
      };
    }
  }

  // --- EMI plan ---
  const emiFields = ["agreementNo", "downPayment", "emiAmount", "tenureMonths", "firstDueDate", "paidAmount"];
  const hasEmi = emiFields.some((f) => present(r, f));
  let planTerms: PlanTerms | null = null;
  const existingPlan = matchedPurchase ? state.planByPurchase.get(matchedPurchase.id) : undefined;
  if (hasEmi && purchaseValues?.paymentType === "finance" && purchaseValues.lenderId) {
    const emiAmountPaise = money(r, "emiAmount", "EMI amount", errors);
    const downPaymentPaise = money(r, "downPayment", "Down payment", errors);
    const paidAmountPaise = money(r, "paidAmount", "Amount paid", errors);
    const tenureText = cellText(r.tenureMonths ?? null);
    const tenureMonths = /^\d{1,3}$/.test(tenureText) ? Number(tenureText) : null;
    if (present(r, "tenureMonths") && tenureMonths === null) errors.push(`Number of EMIs "${tenureText}" isn't a whole number.`);
    const firstDueDate = parseFlexibleDate(r.firstDueDate ?? null);
    if (present(r, "firstDueDate") && !firstDueDate) errors.push(`First EMI date "${cellText(r.firstDueDate ?? null)}" isn't a date.`);

    const terms = {
      lenderId: purchaseValues.lenderId,
      agreementNo: cleanText(r.agreementNo) ?? existingPlan?.agreementNo ?? null,
      downPaymentPaise: downPaymentPaise ?? existingPlan?.downPaymentPaise ?? null,
      emiAmountPaise: emiAmountPaise ?? existingPlan?.emiAmountPaise ?? null,
      tenureMonths: tenureMonths ?? existingPlan?.tenureMonths ?? null,
      firstDueDate: firstDueDate ?? existingPlan?.firstDueDate ?? null,
      paidAmountPaise: paidAmountPaise ?? existingPlan?.paidAmountPaise ?? 0,
    };
    const missing = [
      terms.emiAmountPaise === null ? "EMI amount" : null,
      terms.tenureMonths === null ? "number of EMIs" : null,
      terms.firstDueDate === null ? "first EMI date" : null,
    ].filter(Boolean);
    if (missing.length) {
      notes.push(`EMI plan not created: ${missing.join(", ")} missing.`);
    } else {
      const complete = terms as PlanTerms;
      const problems = emiTermsProblems(complete);
      if (problems.length) errors.push(...problems);
      else if (complete.firstDueDate < purchaseValues.purchaseDate) errors.push("First EMI date is before the purchase date.");
      else planTerms = complete;
    }
  } else if (hasEmi && purchaseValues && purchaseValues.paymentType === "cash") {
    notes.push("EMI columns ignored for a cash purchase.");
  } else if (purchaseValues?.paymentType === "finance" && !existingPlan) {
    notes.push("Finance purchase imported without an EMI plan; add the EMI details on the customer page.");
  }

  if (errors.length) return { ops: [], outcome: "failed", reasons: [...new Set(errors)] };

  // --- Build operations ---
  if (existing) {
    const changes = changedFields(existing, customerValues, ["name"]);
    if (!present(r, "language")) delete changes.language;
    if (Object.keys(changes).length) ops.push({ type: "updateCustomer", id: existing.id, changes });
  } else {
    ops.push({ type: "createCustomer", values: customerValues });
  }
  if (purchaseValues) {
    if (matchedPurchase) {
      const changes = changedFields(matchedPurchase, purchaseValues);
      if (Object.keys(changes).length) ops.push({ type: "updatePurchase", id: matchedPurchase.id, changes });
    } else {
      ops.push({ type: "createPurchase", values: purchaseValues });
    }
  }
  if (planTerms) {
    if (existingPlan) {
      const changed = (Object.keys(planTerms) as Array<keyof PlanTerms>).some((k) => planTerms![k] !== existingPlan[k]);
      if (changed) ops.push({ type: "updatePlan", planId: existingPlan.id, terms: planTerms });
    } else {
      if (planTerms.paidAmountPaise > totalPayablePaise(planTerms)) {
        return { ops: [], outcome: "failed", reasons: ["Amount paid is more than EMI amount × number of EMIs."] };
      }
      ops.push({ type: "createPlan", terms: planTerms });
    }
  }

  if (ops.length === 0) return { ops, outcome: "skipped", reasons: ["Already up to date.", ...notes] };
  const outcome = ops.some((o) => o.type.startsWith("create")) ? "new" : "updated";
  return { ops, outcome, reasons: notes };
}

function planPaymentRow(r: Record<string, Cell>, state: State): RowPlan {
  if (Object.values(r).every((c) => cellText(c) === "")) return { ops: [], outcome: "skipped", reasons: ["Blank row."] };
  const errors: string[] = [];
  const paid = money(r, "paidAmount", "Amount paid", errors);
  if (paid === null && errors.length === 0) errors.push("Amount paid is missing.");

  let plan: PlanState | undefined;
  const agreement = cleanText(r.agreementNo);
  const bill = normaliseCode(r.billNo);
  const imei = present(r, "imei1") ? normaliseImei(r.imei1) : null;
  if (agreement) {
    const found = state.plansByAgreement.get(agreement) ?? [];
    if (found.length > 1) errors.push(`Agreement number ${agreement} matches ${found.length} plans.`);
    plan = found.length === 1 ? found[0] : undefined;
  }
  if (!plan && bill) {
    const found = (state.financePurchasesByBill.get(bill) ?? []).map((p) => state.planByPurchase.get(p.id)).filter((p): p is PlanState => Boolean(p));
    if (found.length > 1) errors.push(`Bill ${bill} has ${found.length} EMI plans. Use the agreement number or IMEI instead.`);
    plan = found.length === 1 ? found[0] : undefined;
  }
  if (!plan && imei) {
    const purchase = state.purchaseByImei.get(imei);
    plan = purchase ? state.planByPurchase.get(purchase.id) : undefined;
  }
  if (!plan && errors.length === 0) errors.push("No EMI plan matches this agreement number, bill number or IMEI.");
  if (plan?.archived) errors.push("That EMI plan is archived.");
  if (plan && paid !== null && paid > totalPayablePaise(plan)) errors.push("Amount paid is more than EMI amount × number of EMIs.");
  if (errors.length || !plan || paid === null) return { ops: [], outcome: "failed", reasons: [...new Set(errors)] };
  if (plan.paidAmountPaise === paid) return { ops: [], outcome: "skipped", reasons: ["Already up to date."] };
  const terms: PlanTerms = {
    lenderId: plan.lenderId,
    agreementNo: plan.agreementNo,
    downPaymentPaise: plan.downPaymentPaise,
    emiAmountPaise: plan.emiAmountPaise,
    tenureMonths: plan.tenureMonths,
    firstDueDate: plan.firstDueDate,
    paidAmountPaise: paid,
  };
  return { ops: [{ type: "updatePlan", planId: plan.id, terms }], outcome: "updated", reasons: [] };
}

// ---------------------------------------------------------------------------
// Running operations
// ---------------------------------------------------------------------------

async function runOps(ops: Op[], state: State, writer: Writer, existingCustomer: CustomerState | undefined, matched: { purchase?: PurchaseState; plan?: PlanState }) {
  const ctx: RunContext = { customerId: existingCustomer?.id ?? null, purchaseId: matched.purchase?.id ?? null };
  const applied: Array<() => void> = [];
  for (const op of ops) {
    switch (op.type) {
      case "createCustomer": {
        const id = await writer.createCustomer(op.values);
        ctx.customerId = id;
        applied.push(() => {
          const s: CustomerState = { id, ...op.values, archived: false };
          state.customersByMobile.set(s.mobile, s);
          state.customerById.set(id, s);
          if (s.vipCardNo) state.vipOwner.set(s.vipCardNo, id);
        });
        break;
      }
      case "updateCustomer": {
        const before = state.customerById.get(op.id)!;
        await writer.updateCustomer(op.id, op.changes, before);
        applied.push(() => {
          Object.assign(before, op.changes);
          if (op.changes.vipCardNo) state.vipOwner.set(op.changes.vipCardNo, op.id);
        });
        break;
      }
      case "createPurchase": {
        const customerId = ctx.customerId!;
        const id = await writer.createPurchase(customerId, op.values);
        ctx.purchaseId = id;
        applied.push(() => {
          const s: PurchaseState = { id, customerId, ...op.values, archived: false };
          if (s.imei1) state.purchaseByImei.set(s.imei1, s);
          if (s.imei2) state.purchaseByImei.set(s.imei2, s);
          state.purchaseById.set(id, s);
          state.purchasesByCustomer.set(customerId, [...(state.purchasesByCustomer.get(customerId) ?? []), s]);
          if (s.paymentType === "finance") state.financePurchasesByBill.set(s.billNo, [...(state.financePurchasesByBill.get(s.billNo) ?? []), s]);
        });
        break;
      }
      case "updatePurchase": {
        const before = matched.purchase!;
        await writer.updatePurchase(op.id, op.changes, before);
        applied.push(() => {
          Object.assign(before, op.changes);
          if (before.imei1) state.purchaseByImei.set(before.imei1, before);
          if (before.imei2) state.purchaseByImei.set(before.imei2, before);
        });
        break;
      }
      case "createPlan": {
        const purchaseId = ctx.purchaseId!;
        const id = await writer.createPlan(purchaseId, ctx.customerId!, op.terms);
        applied.push(() => {
          const s: PlanState = {
            id,
            purchaseId,
            ...op.terms,
            status: "active",
            closeReason: null,
            closedAt: null,
            closedBy: null,
            nextDueDate: null,
            archived: false,
          };
          state.planByPurchase.set(purchaseId, s);
          state.planById.set(id, s);
          if (s.agreementNo) state.plansByAgreement.set(s.agreementNo, [...(state.plansByAgreement.get(s.agreementNo) ?? []), s]);
        });
        break;
      }
      case "updatePlan": {
        const plan = state.planById.get(op.planId)!;
        const customerId = ctx.customerId ?? state.purchaseById.get(plan.purchaseId)?.customerId ?? null;
        await writer.updatePlan(plan, customerId, op.terms);
        applied.push(() => Object.assign(plan, op.terms));
        break;
      }
    }
  }
  return applied;
}

function memoryWriter(state: State): Writer {
  const next = () => state.nextVirtualId--;
  return {
    createCustomer: async () => next(),
    updateCustomer: async () => undefined,
    createPurchase: async () => next(),
    updatePurchase: async () => undefined,
    createPlan: async () => next(),
    updatePlan: async () => undefined,
  };
}

function dbWriter(tx: DbOrTx, actor: Actor, importId: number): Writer {
  const source = { importId };
  return {
    async createCustomer(values) {
      const withConsent = await withInboundConsent(tx, values.mobile, { ...values, source: "import" as const, importId, createdBy: actor.id });
      const [row] = await tx.insert(customers).values(withConsent).returning({ id: customers.id });
      await linkInboundEvents(tx, row!.id, values.mobile);
      const consent = withConsent.optedOutAt ? { optedOutAt: withConsent.optedOutAt, optOutReason: withConsent.optOutReason } : withConsent.offersOptIn ? { offersOptIn: true, offersOptInSource: withConsent.offersOptInSource } : {};
      await audit(tx, actor, { action: "customer.created", entity: "customer", entityId: row!.id, customerId: row!.id, after: { ...snapshot({ ...values, ...consent }), ...source } });
      return row!.id;
    },
    async updateCustomer(id, changes, before) {
      await tx.update(customers).set(changes).where(eq(customers.id, id));
      const d = diff(snapshot(before), snapshot({ ...before, ...changes }));
      if (d) await audit(tx, actor, { action: "customer.updated", entity: "customer", entityId: id, customerId: id, before: d.before, after: { ...d.after, ...source } });
    },
    async createPurchase(customerId, values) {
      const [row] = await tx
        .insert(purchases)
        .values({ customerId, ...values, source: "import", importId, createdBy: actor.id })
        .returning();
      await audit(tx, actor, { action: "purchase.created", entity: "purchase", entityId: row!.id, customerId, after: { ...purchaseAuditView(row!), ...source } });
      return row!.id;
    },
    async updatePurchase(id, changes, before) {
      await tx.update(purchases).set(changes).where(eq(purchases.id, id));
      const d = diff(purchaseAuditView(before), purchaseAuditView({ ...before, ...changes }));
      if (d) await audit(tx, actor, { action: "purchase.updated", entity: "purchase", entityId: id, customerId: before.customerId, before: d.before, after: { ...d.after, ...source } });
    },
    async createPlan(purchaseId, customerId, terms) {
      const now = new Date();
      const [row] = await tx
        .insert(emiPlans)
        .values({ purchaseId, ...terms, paidUpdatedAt: now, paidUpdatedBy: actor.id, ...statusAfterChange(null, terms, actor, now) })
        .returning();
      await audit(tx, actor, { action: "emi_plan.created", entity: "emi_plan", entityId: row!.id, customerId, after: { ...planAuditView(row!), ...source } });
      return row!.id;
    },
    async updatePlan(plan, customerId, terms) {
      const now = new Date();
      // Re-read the plan under a lock and change only what the file changes
      // (compared with what the import planned from), so edits made while a
      // long import runs, such as the admin closing the plan, are kept.
      const [current] = await tx.select().from(emiPlans).where(eq(emiPlans.id, plan.id)).for("update");
      if (!current) throw new UserError("That EMI plan no longer exists.");
      const intended: Partial<PlanTerms> = {};
      for (const k of Object.keys(terms) as Array<keyof PlanTerms>) {
        if (terms[k] !== plan[k]) (intended as Record<string, unknown>)[k] = terms[k];
      }
      const nextTerms: PlanTerms = {
        lenderId: current.lenderId,
        agreementNo: current.agreementNo,
        downPaymentPaise: current.downPaymentPaise,
        emiAmountPaise: current.emiAmountPaise,
        tenureMonths: current.tenureMonths,
        firstDueDate: current.firstDueDate,
        paidAmountPaise: current.paidAmountPaise,
        ...intended,
      };
      const problems = emiTermsProblems(nextTerms);
      if (problems.length) throw new UserError(problems[0]!);
      const status = statusAfterChange(current, nextTerms, actor, now);
      const paidChanged = current.paidAmountPaise !== nextTerms.paidAmountPaise;
      await tx
        .update(emiPlans)
        .set({ ...nextTerms, ...status, ...(paidChanged ? { paidUpdatedAt: now, paidUpdatedBy: actor.id } : {}) })
        .where(eq(emiPlans.id, plan.id));
      const d = diff(planAuditView(current), planAuditView({ ...current, ...nextTerms, ...status }));
      if (d) {
        await audit(tx, actor, {
          action: paidChanged && Object.keys(d.after).every((k) => ["paidAmountPaise", "nextDueDate", "status", "closeReason"].includes(k)) ? "emi_plan.paid_updated" : "emi_plan.updated",
          entity: "emi_plan",
          entityId: plan.id,
          customerId,
          before: d.before,
          after: { ...d.after, ...source },
        });
      }
      Object.assign(plan, nextTerms, status);
    },
  };
}

// ---------------------------------------------------------------------------
// Entry points
// ---------------------------------------------------------------------------

export type ProcessResult = { counts: ImportCounts; rows: ImportReportRow[] };

function mapRows(rows: Cell[][], headers: string[], mapping: Record<string, string>): Array<Record<string, Cell>> {
  const index = new Map(headers.map((h, i) => [h, i]));
  return rows.map((cells) => {
    const out: Record<string, Cell> = {};
    for (const [field, header] of Object.entries(mapping)) {
      const i = index.get(header);
      if (i !== undefined) out[field] = cells[i] ?? null;
    }
    return out;
  });
}

function planRow(kind: ImportKind, r: Record<string, Cell>, state: State): RowPlan {
  return kind === "customers" ? planCustomerRow(r, state) : planPaymentRow(r, state);
}

function context(kind: ImportKind, r: Record<string, Cell>, state: State) {
  if (kind !== "customers") return { customer: undefined, purchase: undefined };
  const mobile = normaliseMobile(r.mobile);
  const customer = mobile ? state.customersByMobile.get(mobile) : undefined;
  let purchase: PurchaseState | undefined;
  for (const k of ["imei1", "imei2"]) {
    const imei = normaliseImei(r[k]);
    if (imei && state.purchaseByImei.has(imei)) purchase = state.purchaseByImei.get(imei);
  }
  if (!purchase && customer) {
    const bill = normaliseCode(r.billNo);
    const model = cleanText(r.model)?.toLowerCase() ?? null;
    purchase = (state.purchasesByCustomer.get(customer.id) ?? []).find((p) => p.billNo === bill && !p.imei1 && (p.model?.toLowerCase() ?? null) === model);
  }
  return { customer, purchase };
}

function track(state: State, r: Record<string, Cell>, rowNo: number) {
  const bill = normaliseCode(r.billNo) ?? "";
  for (const k of ["imei1", "imei2"]) {
    const imei = normaliseImei(r[k]);
    if (/^\d{15}$/.test(imei) && !state.imeiRow.has(imei)) state.imeiRow.set(imei, { row: rowNo, billNo: bill });
  }
}

function summarise(results: ImportReportRow[]): ImportCounts {
  const counts: ImportCounts = { new: 0, updated: 0, skipped: 0, failed: 0 };
  for (const r of results) counts[r.outcome] += 1;
  return counts;
}

/** The dry run: nothing is written. */
export async function dryRunImport(db: DbOrTx, kind: ImportKind, headers: string[], rows: Cell[][], mapping: Record<string, string>): Promise<ProcessResult> {
  const mapped = mapRows(rows, headers, mapping);
  const state = await loadState(db, mapped);
  const writer = memoryWriter(state);
  const results: ImportReportRow[] = [];
  for (let i = 0; i < mapped.length; i++) {
    const rowNo = sheetRowNumber(i);
    const r = mapped[i]!;
    const plan = planRow(kind, r, state);
    if (plan.ops.length) {
      const ctx = context(kind, r, state);
      const applied = await runOps(plan.ops, state, writer, ctx.customer, { purchase: ctx.purchase });
      applied.forEach((f) => f());
    }
    if (plan.outcome !== "failed") track(state, r, rowNo);
    results.push({ row: rowNo, outcome: plan.outcome, reasons: plan.reasons });
  }
  return { counts: summarise(results), rows: results };
}

/** The import: each row is written in its own savepoint, in batches. */
export async function executeImport(
  db: Db,
  actor: Actor,
  importId: number,
  kind: ImportKind,
  headers: string[],
  rows: Cell[][],
  mapping: Record<string, string>,
  onProgress?: (done: number, counts: ImportCounts) => Promise<void>,
): Promise<ProcessResult> {
  const mapped = mapRows(rows, headers, mapping);
  const state = await loadState(db, mapped);
  const results: ImportReportRow[] = [];
  const BATCH = 200;
  for (let start = 0; start < mapped.length; start += BATCH) {
    await db.transaction(async (tx) => {
      for (let i = start; i < Math.min(start + BATCH, mapped.length); i++) {
        const rowNo = sheetRowNumber(i);
        const r = mapped[i]!;
        const plan = planRow(kind, r, state);
        if (plan.ops.length === 0) {
          if (plan.outcome !== "failed") track(state, r, rowNo);
          results.push({ row: rowNo, outcome: plan.outcome, reasons: plan.reasons });
          continue;
        }
        try {
          const ctx = context(kind, r, state);
          const applied = await tx.transaction((sp) => runOps(plan.ops, state, dbWriter(sp, actor, importId), ctx.customer, { purchase: ctx.purchase }));
          applied.forEach((f) => f());
          track(state, r, rowNo);
          results.push({ row: rowNo, outcome: plan.outcome, reasons: plan.reasons });
        } catch (err) {
          const friendly = err instanceof UserError ? err : friendlyDbError(err);
          if (!friendly) log.error("Import row failed", { importId, row: rowNo, error: errorMessage(err) });
          results.push({ row: rowNo, outcome: "failed", reasons: [friendly?.message ?? "Couldn't save this row. Check its values."] });
        }
      }
    });
    await onProgress?.(Math.min(start + BATCH, mapped.length), summarise(results));
  }
  return { counts: summarise(results), rows: results };
}

