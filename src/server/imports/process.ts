import { billingConsent } from "../services/billing-consent";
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
 *
 * Lenders and brands are found by their names and other names (Settings →
 * Lenders and brands). Without a brand column, the brand is looked for in the
 * model name; a Tally ledger ("Paid through") gives cash or finance and the
 * lender. The EMI import adds plans to finance purchases already in the app,
 * or updates their terms and paid amounts.
 */
import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { formatImei, imeiProblem, normaliseImei } from "@/lib/imei";
import {
  cellText,
  hasFinanceMarker,
  isCatchAllName,
  ledgerKind,
  parseFlexibleDate,
  parseItemType,
  parseLanguage,
  parsePaymentType,
  parseYesNo,
  type Cell,
} from "@/lib/import-values";
import { brandKey, brandMatcher, findBrandInText, lenderKey, nameIndex, type BrandMatcher } from "@/lib/list-match";
import { parseRupeesToPaise } from "@/lib/money";
import { normaliseMobile } from "@/lib/phone";
import { LANGUAGES, type Language } from "@/lib/schemas";
import { cleanText, normaliseCode } from "@/lib/utils";
import { advancePaidPaise, carriedPaidPaise, emiTermsProblems, totalPayablePaise } from "@/lib/emi";
import { formatPlainDate, istDateOf, todayIST } from "@/lib/dates";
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
  type ImportReport,
  type ImportReportRow,
  type ImportRowOutcome,
} from "../db/schema";
import { friendlyDbError, UserError } from "../errors";
import { errorMessage, log } from "../log";
import { planAuditView, statusAfterChange } from "../services/emis";
import { fillCustomerName, linkInboundEvents, withInboundConsent } from "../services/customers";
import { purchaseAuditView } from "../services/purchases";
import type { ImportKind as AnyImportKind } from "./fields";
import type { ParsedSheet, RowMeta } from "./sheet";

/** VIP cards are read by ./vip-cards.ts. */
type ImportKind = Exclude<AnyImportKind, "vip_cards">;

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

type CustomerState = {
  id: number;
  /** Null for a customer from a Tally bill without a buyer name. */
  name: string | null;
  mobile: string;
  altMobile: string | null;
  address: string | null;
  dob: string | null;
  language: Language;
  notes: string | null;
  remindersOptIn: boolean;
  remindersOptInAt: Date | null;
  remindersOptInSource: string | null;
  remindersWithdrawnAt: Date | null;
  offersOptIn: boolean;
  offersOptInAt: Date | null;
  offersOptInSource: string | null;
  offersWithdrawnAt: Date | null;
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
  advanceEmis: number;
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
  /** When this run started: recorded with any consent a row adds. */
  now: Date;
  customersByMobile: Map<string, CustomerState>;
  customerById: Map<number, CustomerState>;
  purchaseByImei: Map<string, PurchaseState>;
  purchasesByCustomer: Map<number, PurchaseState[]>;
  planByPurchase: Map<number, PlanState>;
  planById: Map<number, PlanState>;
  purchaseById: Map<number, PurchaseState>;
  plansByAgreement: Map<string, PlanState[]>;
  financePurchasesByBill: Map<string, PurchaseState[]>;
  /** Brand and lender names and other names, keyed with brandKey and lenderKey. */
  brandByName: Map<string, number>;
  lenderByName: Map<string, number>;
  /** Lenders' names and other names separately, for reading Tally ledgers. */
  lenderNames: Map<string, number>;
  lenderAliases: Map<string, number>;
  /** Lenders that are also banks (IDFC FIRST Bank): the shop may bank with them too. */
  bankLenders: Set<number>;
  lenderNameById: Map<number, string>;
  /** How each Tally ledger in the file was read, for the report. */
  ledgers: Map<string, { reading: string; rows: number }>;
  /** Active brands, to recognise one in a model name. */
  brands: BrandMatcher;
  imeiRow: Map<string, { row: number; billNo: string }>;
  nextVirtualId: number;
};

export const chunk = <T>(list: T[], size = 1000): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
};

async function loadState(db: DbOrTx, rows: Array<Record<string, Cell>>, extraMobile?: string): Promise<State> {
  const mobiles = new Set<string>(extraMobile ? [extraMobile] : []);
  const imeis = new Set<string>();
  const agreements = new Set<string>();
  const bills = new Set<string>();
  for (const r of rows) {
    const m = normaliseMobile(r.mobile);
    if (m) mobiles.add(m);
    for (const k of ["imei1", "imei2"]) {
      const i = normaliseImei(r[k]);
      if (/^\d{15}$/.test(i)) imeis.add(i);
    }
    const a = cleanText(r.agreementNo);
    if (a) agreements.add(a);
    const b = normaliseCode(r.billNo);
    if (b) bills.add(b);
  }

  const state: State = {
    now: new Date(),
    customersByMobile: new Map(),
    customerById: new Map(),
    purchaseByImei: new Map(),
    purchasesByCustomer: new Map(),
    planByPurchase: new Map(),
    planById: new Map(),
    purchaseById: new Map(),
    plansByAgreement: new Map(),
    financePurchasesByBill: new Map(),
    brandByName: new Map(),
    lenderByName: new Map(),
    lenderNames: new Map(),
    lenderAliases: new Map(),
    bankLenders: new Set(),
    lenderNameById: new Map(),
    ledgers: new Map(),
    brands: [],
    imeiRow: new Map(),
    nextVirtualId: -1,
  };

  // Oldest first, so if two entries ever share a name, the same one always wins.
  const brandRows = await db.select({ id: brands.id, name: brands.name, aliases: brands.aliases, active: brands.active }).from(brands).orderBy(brands.id);
  const lenderRows = await db.select({ id: lenders.id, name: lenders.name, aliases: lenders.aliases }).from(lenders).orderBy(lenders.id);
  state.brandByName = nameIndex(brandRows, brandKey);
  state.lenderByName = nameIndex(lenderRows, lenderKey);
  state.lenderNames = nameIndex(lenderRows.map((l) => ({ ...l, aliases: [] })), lenderKey);
  state.lenderAliases = nameIndex(lenderRows.map((l) => ({ ...l, name: "" })), lenderKey);
  state.bankLenders = new Set(lenderRows.filter((l) => /\bbank\b/i.test(l.name)).map((l) => l.id));
  state.lenderNameById = new Map(lenderRows.map((l) => [l.id, l.name]));
  state.brands = brandMatcher(brandRows.filter((b) => b.active));

  const addCustomer = (c: typeof customers.$inferSelect) => {
    const s: CustomerState = {
      id: c.id,
      name: c.name,
      mobile: c.mobile,
      altMobile: c.altMobile,
      address: c.address,
      dob: c.dob,
      language: c.language,
      notes: c.notes,
      remindersOptIn: c.remindersOptIn,
      remindersOptInAt: c.remindersOptInAt,
      remindersOptInSource: c.remindersOptInSource,
      remindersWithdrawnAt: c.remindersWithdrawnAt,
      offersOptIn: c.offersOptIn,
      offersOptInAt: c.offersOptInAt,
      offersOptInSource: c.offersOptInSource,
      offersWithdrawnAt: c.offersWithdrawnAt,
      archived: Boolean(c.archivedAt),
    };
    state.customersByMobile.set(c.mobile, s);
    state.customerById.set(c.id, s);
  };
  for (const part of chunk([...mobiles])) {
    for (const c of await db.select().from(customers).where(inArray(customers.mobile, part))) addCustomer(c);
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
      advanceEmis: p.advanceEmis,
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
  // The customers of purchases found by IMEI, bill or agreement number, so an EMI
  // row without a known mobile can still record its customer's consent.
  const purchaseCustomers = [...new Set([...state.purchaseById.values()].map((p) => p.customerId))].filter((id) => !state.customerById.has(id));
  for (const part of chunk(purchaseCustomers)) {
    for (const c of await db.select().from(customers).where(inArray(customers.id, part))) addCustomer(c);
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
  | { type: "createPlan"; terms: PlanTerms; purchaseId?: number; customerId?: number }
  /** Without an amount paid in the file, the amount paid is worked out from the plan as it is when written. */
  | { type: "updatePlan"; planId: number; terms: PlanTerms; paidFromFile: boolean };

/** What to do with a row. `ref` names the bill it turned out to be about, for the report. */
type RowPlan = { ops: Op[]; outcome: ImportRowOutcome; reasons: string[]; ref?: string };

/** Ids assigned while running a row's operations, in order. */
type RunContext = { customerId: number | null; purchaseId: number | null };

interface Writer {
  /** Returns the values as stored: the database writer adds a YES the number sent on WhatsApp before it was a customer. */
  createCustomer(values: CustomerValues): Promise<{ id: number; values: CustomerValues }>;
  updateCustomer(id: number, changes: Partial<CustomerValues>, before: CustomerState): Promise<void>;
  createPurchase(customerId: number, values: PurchaseValues): Promise<number>;
  updatePurchase(id: number, changes: Partial<PurchaseValues>, before: PurchaseState): Promise<void>;
  createPlan(purchaseId: number, customerId: number, terms: PlanTerms): Promise<number>;
  updatePlan(plan: PlanState, customerId: number | null, terms: PlanTerms, paidFromFile: boolean): Promise<void>;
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

/** A whole number such as a count of EMIs, or null when the cell is empty. */
function wholeNumber(r: Record<string, Cell>, key: string, label: string, errors: string[]): number | null {
  if (!present(r, key)) return null;
  const text = cellText(r[key] ?? null);
  if (/^\d{1,3}(?:\.0+)?$/.test(text)) return Number.parseInt(text, 10);
  errors.push(`${label} "${text}" isn't a whole number.`);
  return null;
}

/**
 * The values that make an EMI plan, or update its paid amount. A down payment
 * or agreement number alone, as a sales sheet has from the day of the sale,
 * can only add to a plan that exists.
 */
const EMI_DETAIL_KEYS = ["paidAmount", "emiAmount", "tenureMonths", "advanceEmis", "firstDueDate"];
const NO_EMI_DETAILS = "No EMI details in this row yet.";

/** Whether a row has EMI details. A sheet may fill "0" in its advance EMI column before the details are known. */
const hasEmiDetails = (r: Record<string, Cell>) =>
  EMI_DETAIL_KEYS.some((k) => present(r, k) && !(k === "advanceEmis" && /^0+(?:\.0+)?$/.test(cellText(r[k] ?? null))));

type LedgerReading = { kind: "finance" | "cash" | "bank" | "unknown-finance" | "other"; lenderId: number | null };

/**
 * A Tally ledger ("Paid through"): a lender's other name, or its name, means
 * finance with that lender; Cash or a bank account means cash. A lender that
 * is also a bank matches by name only with a finance word ("IDFC FIRST BANK
 * (DEBTOR)"), so the shop's own account there stays cash. Each reading is
 * counted for the report, so the admin can check them before importing.
 */
function readLedger(ledger: string, state: State): LedgerReading {
  const key = lenderKey(ledger);
  const byAlias = key ? state.lenderAliases.get(key) : undefined;
  const byName = key ? state.lenderNames.get(key) : undefined;
  let reading: LedgerReading;
  if (byAlias !== undefined) reading = { kind: "finance", lenderId: byAlias };
  else if (byName !== undefined && (!state.bankLenders.has(byName) || hasFinanceMarker(ledger))) reading = { kind: "finance", lenderId: byName };
  else {
    const kind = ledgerKind(ledger);
    reading = { kind: kind === "finance" ? "unknown-finance" : kind, lenderId: null };
  }
  const seen = state.ledgers.get(ledger);
  if (seen) seen.rows += 1;
  else state.ledgers.set(ledger, { reading: describeReading(reading, state), rows: 1 });
  return reading;
}

function describeReading(reading: LedgerReading, state: State): string {
  switch (reading.kind) {
    case "finance":
      return `Finance with ${state.lenderNameById.get(reading.lenderId!) ?? "a lender"}`;
    case "cash":
      return "Cash";
    case "bank":
      return "Cash (bank, card or UPI)";
    case "unknown-finance":
      return "Not imported: looks like a finance company that isn't in the lender list";
    case "other":
      return "Cash (another ledger)";
  }
}

// ---------------------------------------------------------------------------
// Consent (SPEC §3.8): a Yes records it; a No or a blank leaves it as it is, so
// an old sheet can't undo consent given since. Customers withdraw it on their
// page, or by replying STOP.
// ---------------------------------------------------------------------------

const CONSENT_KEYS = ["remindersOptIn", "offersOptIn"] as const;
type ConsentKey = (typeof CONSENT_KEYS)[number];
type ConsentValues = Pick<
  CustomerState,
  "remindersOptIn" | "remindersOptInAt" | "remindersOptInSource" | "remindersWithdrawnAt" | "offersOptIn" | "offersOptInAt" | "offersOptInSource" | "offersWithdrawnAt"
>;
type RowConsent = { yes: ConsentKey[]; notes: string[] };
const CONSENT_NAMES: Record<ConsentKey, string> = { remindersOptIn: "EMI reminder consent", offersOptIn: "Offers consent" };
export const IMPORTED_CONSENT_SOURCE = "Imported from a sheet";
const NO_CONSENT_CUSTOMER = "The consent wasn't recorded, because the row's mobile number doesn't match a customer.";
const ARCHIVED_CONSENT = "The consent wasn't recorded, because the customer's record is archived.";
const withdrawnNote = (what: string, at: Date) =>
  `The customer withdrew consent to ${what} on ${formatPlainDate(istDateOf(at))}, so the sheet's Yes wasn't recorded. If they agree again, tick it on their page.`;

/** The consents a row says Yes to, and notes for values that are neither Yes nor No. */
function readConsent(r: Record<string, Cell>): RowConsent {
  const out: RowConsent = { yes: [], notes: [] };
  for (const key of CONSENT_KEYS) {
    if (!present(r, key)) continue;
    const answer = parseYesNo(r[key] ?? null);
    if (answer === true) out.yes.push(key);
    else if (answer === null) out.notes.push(`${CONSENT_NAMES[key]} "${cellText(r[key] ?? null)}" isn't Yes or No, so it was left as it was.`);
  }
  return out;
}

/** The customer's consent as it stands, or none for a new customer. */
function consentOf(c: CustomerState | undefined): ConsentValues {
  return {
    remindersOptIn: c?.remindersOptIn ?? false,
    remindersOptInAt: c?.remindersOptInAt ?? null,
    remindersOptInSource: c?.remindersOptInSource ?? null,
    remindersWithdrawnAt: c?.remindersWithdrawnAt ?? null,
    offersOptIn: c?.offersOptIn ?? false,
    offersOptInAt: c?.offersOptInAt ?? null,
    offersOptInSource: c?.offersOptInSource ?? null,
    offersWithdrawnAt: c?.offersWithdrawnAt ?? null,
  };
}

/**
 * The fields that record the consents a row adds and the customer doesn't
 * have. Consent the customer withdrew in the app is never added back by an
 * import: a note says so instead.
 */
function consentToAdd(c: CustomerState | undefined, yes: ConsentKey[], now: Date): { changes: Partial<ConsentValues>; notes: string[] } {
  const changes: Partial<ConsentValues> = {};
  const notes: string[] = [];
  if (yes.includes("remindersOptIn") && !c?.remindersOptIn) {
    if (c?.remindersWithdrawnAt) notes.push(withdrawnNote("EMI reminders", c.remindersWithdrawnAt));
    else Object.assign(changes, { remindersOptIn: true, remindersOptInAt: now, remindersOptInSource: IMPORTED_CONSENT_SOURCE });
  }
  if (yes.includes("offersOptIn") && !c?.offersOptIn) {
    if (c?.offersWithdrawnAt) notes.push(withdrawnNote("offers", c.offersWithdrawnAt));
    else Object.assign(changes, { offersOptIn: true, offersOptInAt: now, offersOptInSource: IMPORTED_CONSENT_SOURCE });
  }
  return { changes, notes };
}

/** What a row's consent does to an existing customer: the update that records it, and notes for the report. */
function consentForCustomer(c: CustomerState | undefined, consent: RowConsent, now: Date): { op?: Op; recorded?: string; notes: string[] } {
  if (consent.yes.length === 0) return { notes: consent.notes };
  if (!c) return { notes: [...consent.notes, NO_CONSENT_CUSTOMER] };
  if (c.archived) return { notes: [...consent.notes, ARCHIVED_CONSENT] };
  const added = consentToAdd(c, consent.yes, now);
  const notes = [...consent.notes, ...added.notes];
  if (Object.keys(added.changes).length === 0) return { notes };
  const what = [added.changes.remindersOptIn && "EMI reminders", added.changes.offersOptIn && "offers"].filter(Boolean).join(" and ");
  return { op: { type: "updateCustomer", id: c.id, changes: added.changes }, recorded: `Recorded the customer's consent to ${what}.`, notes };
}

function planCustomerRow(r: Record<string, Cell>, state: State, nameOptional = false): RowPlan {
  const errors: string[] = [];
  const notes: string[] = [];
  const ops: Op[] = [];

  if (Object.values(r).every((c) => cellText(c) === "")) return { ops, outcome: "skipped", reasons: ["Blank row."] };

  // --- Customer ---
  const name = cleanText(r.name);
  if (!name && !nameOptional) errors.push("Customer name is missing.");
  const mobile = normaliseMobile(r.mobile);
  if (!mobile) errors.push(present(r, "mobile") ? `Mobile "${cellText(r.mobile ?? null)}" isn't a valid Indian mobile number.` : "Mobile is missing.");
  const altMobile = present(r, "altMobile") ? normaliseMobile(r.altMobile) : null;
  if (present(r, "altMobile") && !altMobile) errors.push(`Alternate mobile "${cellText(r.altMobile ?? null)}" isn't valid.`);
  const dob = present(r, "dob") ? parseFlexibleDate(r.dob ?? null) : null;
  if (present(r, "dob") && !dob) errors.push(`Date of birth "${cellText(r.dob ?? null)}" isn't a date.`);
  const language = present(r, "language") ? parseLanguage(r.language ?? null) : null;
  if (present(r, "language") && !language) errors.push(`Language "${cellText(r.language ?? null)}" should be ${Object.values(LANGUAGES).join(", ")}.`);

  const existing = mobile ? state.customersByMobile.get(mobile) : undefined;
  if (existing?.archived) errors.push("This customer's record is archived. Restore it before importing.");

  const consent = readConsent(r);
  const addedConsent = consentToAdd(existing, consent.yes, state.now);
  notes.push(...consent.notes, ...addedConsent.notes);
  const customerValues: CustomerValues = {
    name,
    mobile: mobile ?? "",
    altMobile,
    address: cleanText(r.address),
    dob,
    language: language ?? existing?.language ?? "en",
    notes: cleanText(r.notes),
    ...consentOf(existing),
    ...addedConsent.changes,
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
      const brand = cellText(r.brand ?? null);
      brandId = state.brandByName.get(brandKey(brand)) ?? null;
      if (brandId === null && isCatchAllName(brand)) {
        // A sheet's "Others" choice names no brand: look for one in the model name instead.
        brandId = present(r, "model") ? findBrandInText(cellText(r.model ?? null), state.brands) : null;
        if (brandId === null) notes.push(`Brand "${brand}" doesn't name a brand, so the brand was left empty.`);
      } else if (brandId === null) {
        errors.push(`Brand "${brand}" isn't in the brand list. Add it, or add it as another name of a brand, in Settings → Lenders and brands.`);
      }
    } else if (present(r, "model")) {
      // No brand column (a Tally register, say): look for one in the model name.
      brandId = findBrandInText(cellText(r.model ?? null), state.brands);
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
    if (brandId === null && isPhone && !present(r, "brand") && present(r, "model")) {
      notes.push(`No brand in the list matches "${cellText(r.model ?? null)}". Add the brand, or another name for it, in Settings → Lenders and brands, then run the dry run again.`);
    }

    const amountPaise = money(r, "amount", "Amount", errors);
    if (amountPaise === null && !present(r, "amount")) errors.push("Amount is missing.");

    let lenderId: number | null = null;
    if (present(r, "lender")) {
      const lender = cellText(r.lender ?? null);
      lenderId = state.lenderByName.get(lenderKey(lender)) ?? null;
      if (lenderId === null) {
        errors.push(
          isCatchAllName(lender)
            ? `Finance company "${lender}" doesn't say which company it is, and reminders name the company. Put the company's name in the file, then run the dry run again.`
            : `Finance company "${lender}" isn't in the lender list. Add it, or add it as another name of a lender, in Settings → Lenders and brands.`,
        );
      }
    } else if (present(r, "ledger")) {
      const ledger = cellText(r.ledger ?? null);
      const read = readLedger(ledger, state);
      lenderId = read.lenderId;
      if (read.kind === "unknown-finance") {
        errors.push(`Ledger "${ledger}" looks like a finance company that isn't in the lender list. Add it, or add "${ledger}" as another name of a lender, in Settings → Lenders and brands.`);
      } else if (read.kind === "other") {
        notes.push(`Paid through the ledger "${ledger}", so it was imported as a cash sale.`);
      }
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
  const emiFields = ["agreementNo", "downPayment", ...EMI_DETAIL_KEYS];
  const hasEmi = emiFields.some((f) => present(r, f));
  const noDetailsNote = "No EMI details yet, so no reminders can be sent. Add them under EMIs → Needs details, or import them.";
  let planTerms: PlanTerms | null = null;
  const existingPlan = matchedPurchase ? state.planByPurchase.get(matchedPurchase.id) : undefined;
  if (hasEmi && purchaseValues?.paymentType === "finance" && purchaseValues.lenderId) {
    const emiAmountPaise = money(r, "emiAmount", "EMI amount", errors);
    const downPaymentPaise = money(r, "downPayment", "Down payment", errors);
    const paidAmountPaise = money(r, "paidAmount", "Amount paid", errors);
    const tenureText = cellText(r.tenureMonths ?? null);
    const tenureMonths = /^\d{1,3}$/.test(tenureText) ? Number(tenureText) : null;
    if (present(r, "tenureMonths") && tenureMonths === null) errors.push(`Number of EMIs "${tenureText}" isn't a whole number.`);
    const advanceEmis = wholeNumber(r, "advanceEmis", "EMIs paid in advance", errors);
    const firstDueDate = parseFlexibleDate(r.firstDueDate ?? null);
    if (present(r, "firstDueDate") && !firstDueDate) errors.push(`First EMI date "${cellText(r.firstDueDate ?? null)}" isn't a date.`);

    const terms = {
      lenderId: purchaseValues.lenderId,
      agreementNo: cleanText(r.agreementNo) ?? existingPlan?.agreementNo ?? null,
      downPaymentPaise: downPaymentPaise ?? existingPlan?.downPaymentPaise ?? null,
      emiAmountPaise: emiAmountPaise ?? existingPlan?.emiAmountPaise ?? null,
      tenureMonths: tenureMonths ?? existingPlan?.tenureMonths ?? null,
      advanceEmis: advanceEmis ?? existingPlan?.advanceEmis ?? 0,
      firstDueDate: firstDueDate ?? existingPlan?.firstDueDate ?? null,
      paidAmountPaise: paidAmountPaise ?? existingPlan?.paidAmountPaise ?? 0,
    };
    const missing = [
      terms.emiAmountPaise === null ? "EMI amount" : null,
      terms.tenureMonths === null ? "number of EMIs" : null,
      terms.firstDueDate === null ? "first EMI date" : null,
    ].filter(Boolean);
    if (missing.length) {
      // A sales sheet has the down payment from the day of the sale; the EMI details come later.
      notes.push(hasEmiDetails(r) ? `EMI plan not created: ${missing.join(", ")} missing.` : noDetailsNote);
    } else {
      const complete = terms as PlanTerms;
      // Without an amount paid in the file, EMIs paid in advance count as paid, and what was paid beyond them is kept.
      if (paidAmountPaise === null) complete.paidAmountPaise = existingPlan ? carriedPaidPaise(existingPlan, complete) : advancePaidPaise(complete);
      const problems = emiTermsProblems(complete);
      if (problems.length) errors.push(...problems);
      else if (complete.firstDueDate < purchaseValues.purchaseDate) errors.push("First EMI date is before the purchase date.");
      else planTerms = complete;
    }
  } else if (hasEmi && purchaseValues && purchaseValues.paymentType === "cash") {
    notes.push("EMI columns ignored for a cash purchase.");
  } else if (purchaseValues?.paymentType === "finance" && !existingPlan) {
    notes.push(noDetailsNote);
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
      if (changed) ops.push({ type: "updatePlan", planId: existingPlan.id, terms: planTerms, paidFromFile: present(r, "paidAmount") });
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

const failed = (reasons: string[]): RowPlan => ({ ops: [], outcome: "failed", reasons: [...new Set(reasons)] });

/**
 * The finance purchase a row of the EMI import is about, found by agreement
 * number, IMEI or bill number. The mobile is used only when the row has none
 * of those, and only when the customer has one finance purchase, so a row
 * whose IMEI isn't in the app can't land on the customer's older purchase.
 * Identifiers that point at different purchases are an error.
 */
function findEmiPurchase(r: Record<string, Cell>, state: State): { purchase?: PurchaseState; problems: string[] } {
  const problems: string[] = [];
  const tried: string[] = [];
  const found: Array<{ by: string; purchase: PurchaseState }> = [];

  const agreement = cleanText(r.agreementNo);
  if (agreement) {
    tried.push("agreement number");
    const plans = state.plansByAgreement.get(agreement) ?? [];
    if (plans.length > 1) problems.push(`Agreement number ${agreement} matches ${plans.length} plans. Add the IMEI or bill number instead.`);
    const purchase = plans.length === 1 ? state.purchaseById.get(plans[0]!.purchaseId) : undefined;
    if (purchase) found.push({ by: "agreement number", purchase });
  }
  const imei = present(r, "imei1") ? normaliseImei(r.imei1) : "";
  if (imei) {
    tried.push("IMEI");
    const purchase = state.purchaseByImei.get(imei);
    if (purchase) found.push({ by: "IMEI", purchase });
  }
  const bill = normaliseCode(r.billNo);
  if (bill) {
    tried.push("bill number");
    const list = state.financePurchasesByBill.get(bill) ?? [];
    if (list.length > 1) problems.push(`Bill ${bill} has ${list.length} finance purchases. Add the IMEI or agreement number to say which.`);
    if (list.length === 1) found.push({ by: "bill number", purchase: list[0]! });
  }
  if (present(r, "mobile") && tried.length === 0) {
    tried.push("mobile");
    const mobile = normaliseMobile(r.mobile);
    const customer = mobile ? state.customersByMobile.get(mobile) : undefined;
    if (!mobile) problems.push(`Mobile "${cellText(r.mobile ?? null)}" isn't a valid Indian mobile number.`);
    else if (customer) {
      const finance = (state.purchasesByCustomer.get(customer.id) ?? []).filter((p) => p.paymentType === "finance" && !p.archived);
      if (finance.length > 1) problems.push(`This customer has ${finance.length} finance purchases. Add the IMEI, bill number or agreement number to say which.`);
      else if (finance[0]) found.push({ by: "mobile", purchase: finance[0] });
      else problems.push("This customer has no finance purchase in the app.");
    }
  }

  const ids = [...new Set(found.map((f) => f.purchase.id))];
  if (ids.length > 1) {
    const [a, b] = [found[0]!, found.find((f) => f.purchase.id !== found[0]!.purchase.id)!];
    problems.push(`The ${a.by} and the ${b.by} point to different purchases (bills ${a.purchase.billNo} and ${b.purchase.billNo}).`);
  }
  if (problems.length) return { problems };
  if (!found[0]) {
    const what = tried.length > 1 ? `${tried.slice(0, -1).join(", ")} or ${tried.at(-1)}` : (tried[0] ?? "details");
    return { problems: [`No purchase in the app matches this row's ${what}.`] };
  }
  return { purchase: found[0].purchase, problems };
}

/** A row of the EMI import: add an EMI plan to a finance purchase, or update its terms and paid amount. */
function planEmiRow(r: Record<string, Cell>, state: State): RowPlan {
  if (Object.values(r).every((c) => cellText(c) === "")) return { ops: [], outcome: "skipped", reasons: ["Blank row."] };
  // Consent belongs to the customer: the one with the row's mobile, or else the
  // purchase's. A row whose EMI part is skipped still records it.
  const consent = readConsent(r);
  const mobile = normaliseMobile(r.mobile);
  const byMobile = mobile ? state.customersByMobile.get(mobile) : undefined;
  /** Whose consent a skipped row gives: the customer with its mobile, or else the purchase it names. */
  const skippedRowCustomer = () => {
    if (byMobile || consent.yes.length === 0) return byMobile;
    const { purchase } = findEmiPurchase(r, state);
    return purchase ? state.customerById.get(purchase.customerId) : undefined;
  };
  const skip = (reason: string, ref?: string, customer = skippedRowCustomer()): RowPlan => {
    const result = consentForCustomer(customer, consent, state.now);
    if (result.op) return { ops: [result.op], outcome: "updated", reasons: [reason, result.recorded!, ...result.notes], ref };
    return { ops: [], outcome: "skipped", reasons: [reason, ...result.notes], ref };
  };
  // A sheet of every sale, such as the shop's own, has cash sales, and finance
  // sales whose EMI details aren't filled in yet. Neither is a mistake.
  const hasDetails = hasEmiDetails(r);
  const hasValues = hasDetails || present(r, "downPayment");
  if (present(r, "paymentType") && parsePaymentType(r.paymentType ?? null) === "cash") {
    return skip(hasValues ? "Cash sale, so its EMI columns were ignored." : "Cash sale, so it has no EMI plan.");
  }
  // An agreement number on its own is something to set, once the purchase is found by IMEI, bill or mobile.
  if (!hasValues && !present(r, "agreementNo")) return skip(NO_EMI_DETAILS);
  const errors: string[] = [];
  const paid = money(r, "paidAmount", "Amount paid", errors);
  const emi = money(r, "emiAmount", "EMI amount", errors);
  const down = money(r, "downPayment", "Down payment", errors);
  const tenureText = cellText(r.tenureMonths ?? null);
  const tenure = /^\d{1,3}$/.test(tenureText) ? Number(tenureText) : null;
  if (tenureText && tenure === null) errors.push(`Number of EMIs "${tenureText}" isn't a whole number.`);
  const firstDue = parseFlexibleDate(r.firstDueDate ?? null);
  if (present(r, "firstDueDate") && !firstDue) errors.push(`First EMI date "${cellText(r.firstDueDate ?? null)}" isn't a date.`);
  const advance = wholeNumber(r, "advanceEmis", "EMIs paid in advance", errors);
  const { purchase, problems } = findEmiPurchase(r, state);
  errors.push(...problems);
  if (errors.length || !purchase) return failed(errors);
  const ref = purchase.billNo;
  const customer = byMobile ?? state.customerById.get(purchase.customerId);
  const fail = (reasons: string[]): RowPlan => ({ ...failed(reasons), ref });
  if (purchase.paymentType !== "finance") return fail([`Bill ${purchase.billNo} was a cash sale, so it has no EMI plan.`]);
  if (purchase.archived) return fail([`Bill ${purchase.billNo} is archived. Restore it before importing.`]);

  const plan = state.planByPurchase.get(purchase.id);
  if (plan?.archived) return fail(["That EMI plan is archived."]);
  const agreement = cleanText(r.agreementNo);
  if (plan?.agreementNo && agreement && plan.agreementNo !== agreement) {
    return fail([`The plan for bill ${purchase.billNo} has agreement number ${plan.agreementNo}, not ${agreement}. Check the row, or correct the plan on the customer page.`]);
  }
  if (!plan) {
    if (!hasDetails) return skip(NO_EMI_DETAILS, ref, customer);
    const missing = [emi === null && "EMI amount", tenure === null && "number of EMIs", !firstDue && "first EMI date"].filter(Boolean);
    if (missing.length) return fail([`Bill ${purchase.billNo} has no EMI plan yet. To add one, give the ${missing.join(", ")}.`]);
  }
  const terms: PlanTerms = {
    lenderId: plan?.lenderId ?? purchase.lenderId!,
    agreementNo: agreement ?? plan?.agreementNo ?? null,
    downPaymentPaise: down ?? plan?.downPaymentPaise ?? null,
    emiAmountPaise: emi ?? plan!.emiAmountPaise,
    tenureMonths: tenure ?? plan!.tenureMonths,
    advanceEmis: advance ?? plan?.advanceEmis ?? 0,
    firstDueDate: firstDue ?? plan!.firstDueDate,
    paidAmountPaise: paid ?? plan?.paidAmountPaise ?? 0,
  };
  // Without an amount paid in the row, EMIs paid in advance count as paid, and what was paid beyond them is kept.
  if (paid === null) terms.paidAmountPaise = plan ? carriedPaidPaise(plan, terms) : advancePaidPaise(terms);
  const termProblems = emiTermsProblems(terms);
  if (termProblems.length) return fail(termProblems);
  if (terms.firstDueDate < purchase.purchaseDate) return fail(["First EMI date is before the purchase date."]);

  const rowConsent = consentForCustomer(customer, consent, state.now);
  const consentOps = rowConsent.op ? [rowConsent.op] : [];
  if (plan) {
    const changed = (Object.keys(terms) as Array<keyof PlanTerms>).some((k) => terms[k] !== plan[k]);
    if (!changed) {
      if (rowConsent.op) return { ops: consentOps, outcome: "updated", reasons: [rowConsent.recorded!, ...rowConsent.notes], ref };
      return { ops: [], outcome: "skipped", reasons: ["Already up to date.", ...rowConsent.notes], ref };
    }
    return { ops: [{ type: "updatePlan", planId: plan.id, terms, paidFromFile: paid !== null }, ...consentOps], outcome: "updated", reasons: rowConsent.notes, ref };
  }
  return { ops: [{ type: "createPlan", terms, purchaseId: purchase.id, customerId: purchase.customerId }, ...consentOps], outcome: "new", reasons: rowConsent.notes, ref };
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
        const { id, values } = await writer.createCustomer(op.values);
        ctx.customerId = id;
        applied.push(() => {
          const s: CustomerState = { id, ...values, archived: false };
          state.customersByMobile.set(s.mobile, s);
          state.customerById.set(id, s);
        });
        break;
      }
      case "updateCustomer": {
        const before = state.customerById.get(op.id)!;
        await writer.updateCustomer(op.id, op.changes, before);
        applied.push(() => Object.assign(before, op.changes));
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
        const purchaseId = op.purchaseId ?? ctx.purchaseId!;
        const customerId = op.customerId ?? ctx.customerId!;
        const id = await writer.createPlan(purchaseId, customerId, op.terms);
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
        // Read before writing: the database writer updates the plan in memory too.
        const before = plan.agreementNo;
        await writer.updatePlan(plan, customerId, op.terms, op.paidFromFile);
        applied.push(() => {
          Object.assign(plan, op.terms);
          // Keep finding the plan by its agreement number after the number changes.
          if (plan.agreementNo !== before) {
            if (before) state.plansByAgreement.set(before, (state.plansByAgreement.get(before) ?? []).filter((p) => p !== plan));
            if (plan.agreementNo) state.plansByAgreement.set(plan.agreementNo, [...(state.plansByAgreement.get(plan.agreementNo) ?? []), plan]);
          }
        });
        break;
      }
    }
  }
  return applied;
}

function memoryWriter(state: State): Writer {
  const next = () => state.nextVirtualId--;
  return {
    createCustomer: async (values) => ({ id: next(), values }),
    updateCustomer: async () => undefined,
    createPurchase: async () => next(),
    updatePurchase: async () => undefined,
    createPlan: async () => next(),
    updatePlan: async () => undefined,
  };
}

function dbWriter(tx: DbOrTx, actor: Actor, importId: number | null, tallySourceId?: number): Writer {
  const source = tallySourceId ? { tallySourceId } : { importId };
  return {
    async createCustomer(values) {
      const withConsent = await withInboundConsent(tx, values.mobile, { ...values, source: "import" as const, importId, createdBy: actor.id });
      const [row] = await tx.insert(customers).values(withConsent).returning({ id: customers.id });
      await linkInboundEvents(tx, row!.id, values.mobile);
      const consent = withConsent.optedOutAt ? { optedOutAt: withConsent.optedOutAt, optOutReason: withConsent.optOutReason } : withConsent.offersOptIn ? { offersOptIn: true, offersOptInSource: withConsent.offersOptInSource } : {};
      await audit(tx, actor, { action: "customer.created", entity: "customer", entityId: row!.id, customerId: row!.id, after: { ...snapshot({ ...values, ...consent }), ...source } });
      const stored: CustomerValues = {
        ...values,
        offersOptIn: withConsent.offersOptIn ?? values.offersOptIn,
        offersOptInAt: withConsent.offersOptInAt ?? values.offersOptInAt,
        offersOptInSource: withConsent.offersOptInSource ?? values.offersOptInSource,
      };
      return { id: row!.id, values: stored };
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
      await billingConsent(tx, actor, row!);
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
    async updatePlan(plan, customerId, terms, paidFromFile) {
      const now = new Date();
      // Re-read the plan under a lock and change only what the file changes
      // (compared with what the import planned from), so edits made while a
      // long import runs, such as the admin closing the plan, are kept.
      const [current] = await tx.select().from(emiPlans).where(eq(emiPlans.id, plan.id)).for("update");
      if (!current) throw new UserError("That EMI plan no longer exists.");
      const intended: Partial<PlanTerms> = {};
      for (const k of Object.keys(terms) as Array<keyof PlanTerms>) {
        if (k === "paidAmountPaise" && !paidFromFile) continue;
        if (terms[k] !== plan[k]) (intended as Record<string, unknown>)[k] = terms[k];
      }
      const nextTerms: PlanTerms = {
        lenderId: current.lenderId,
        agreementNo: current.agreementNo,
        downPaymentPaise: current.downPaymentPaise,
        emiAmountPaise: current.emiAmountPaise,
        tenureMonths: current.tenureMonths,
        advanceEmis: current.advanceEmis,
        firstDueDate: current.firstDueDate,
        paidAmountPaise: current.paidAmountPaise,
        ...intended,
      };
      // An amount paid the file doesn't give is worked out from the plan as it is now, so a payment recorded meanwhile is kept.
      if (!paidFromFile) nextTerms.paidAmountPaise = carriedPaidPaise(current, nextTerms);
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

export type ProcessResult = { counts: ImportCounts; rows: ImportReportRow[]; ledgers: LedgerSummary };
type LedgerSummary = NonNullable<ImportReport["ledgers"]>;

const ledgerSummary = (state: State): LedgerSummary =>
  [...state.ledgers].map(([ledger, v]) => ({ ledger, reading: v.reading, rows: v.rows })).sort((a, b) => b.rows - a.rows);

export function mapRows(rows: Cell[][], headers: string[], mapping: Record<string, string>): Array<Record<string, Cell>> {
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
  return kind === "customers" ? planCustomerRow(r, state) : planEmiRow(r, state);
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

/** The rows a sheet gives the import: values, and what the file reader knows about each. */
export type SheetRows = Pick<ParsedSheet, "headers" | "rows" | "meta">;

export const metaFor = (sheet: SheetRows, i: number): RowMeta => sheet.meta[i] ?? { row: i + 2 };

/** What a row is about, for the report: its bill (or agreement) number. */
function refOf(meta: RowMeta, r: Record<string, Cell>, found?: string): { ref?: string } {
  const ref = meta.ref ?? found ?? normaliseCode(r.billNo) ?? cleanText(r.agreementNo) ?? undefined;
  return ref ? { ref } : {};
}

/** A row the file reader already settled, such as a cancelled bill. */
function settled(meta: RowMeta, r: Record<string, Cell>): ImportReportRow | null {
  if (meta.skip) return { row: meta.row, outcome: "skipped", reasons: [meta.skip], ...refOf(meta, r) };
  if (meta.error) return { row: meta.row, outcome: "failed", reasons: [meta.error, ...(meta.notes ?? [])], ...refOf(meta, r) };
  return null;
}

export function report(meta: RowMeta, r: Record<string, Cell>, outcome: ImportRowOutcome, reasons: string[], found?: string): ImportReportRow {
  return { row: meta.row, outcome, reasons: [...reasons, ...(meta.notes ?? [])], ...refOf(meta, r, found) };
}

export function summarise(results: ImportReportRow[]): ImportCounts {
  const counts: ImportCounts = { new: 0, updated: 0, skipped: 0, failed: 0 };
  for (const r of results) counts[r.outcome] += 1;
  return counts;
}

/** The dry run: nothing is written. */
export async function dryRunImport(db: DbOrTx, kind: ImportKind, sheet: SheetRows, mapping: Record<string, string>): Promise<ProcessResult> {
  const mapped = mapRows(sheet.rows, sheet.headers, mapping);
  const state = await loadState(db, mapped);
  const writer = memoryWriter(state);
  const results: ImportReportRow[] = [];
  for (let i = 0; i < mapped.length; i++) {
    const meta = metaFor(sheet, i);
    const r = mapped[i]!;
    const done = settled(meta, r);
    if (done) {
      results.push(done);
      continue;
    }
    const plan = planRow(kind, r, state);
    if (plan.ops.length) {
      const ctx = context(kind, r, state);
      const applied = await runOps(plan.ops, state, writer, ctx.customer, { purchase: ctx.purchase });
      applied.forEach((f) => f());
    }
    if (plan.outcome !== "failed") track(state, r, meta.row);
    results.push(report(meta, r, plan.outcome, plan.reasons, plan.ref));
  }
  return { counts: summarise(results), rows: results, ledgers: ledgerSummary(state) };
}

/** The import: each row is written in its own savepoint, in batches. */
export async function executeImport(
  db: Db,
  actor: Actor,
  importId: number,
  kind: ImportKind,
  sheet: SheetRows,
  mapping: Record<string, string>,
  onProgress?: (done: number, counts: ImportCounts) => Promise<void>,
): Promise<ProcessResult> {
  const mapped = mapRows(sheet.rows, sheet.headers, mapping);
  const state = await loadState(db, mapped);
  const results: ImportReportRow[] = [];
  const BATCH = 200;
  for (let start = 0; start < mapped.length; start += BATCH) {
    await db.transaction(async (tx) => {
      for (let i = start; i < Math.min(start + BATCH, mapped.length); i++) {
        const meta = metaFor(sheet, i);
        const r = mapped[i]!;
        const done = settled(meta, r);
        if (done) {
          results.push(done);
          continue;
        }
        const plan = planRow(kind, r, state);
        if (plan.ops.length === 0) {
          if (plan.outcome !== "failed") track(state, r, meta.row);
          results.push(report(meta, r, plan.outcome, plan.reasons, plan.ref));
          continue;
        }
        try {
          const ctx = context(kind, r, state);
          const applied = await tx.transaction((sp) => runOps(plan.ops, state, dbWriter(sp, actor, importId), ctx.customer, { purchase: ctx.purchase }));
          applied.forEach((f) => f());
          track(state, r, meta.row);
          results.push(report(meta, r, plan.outcome, plan.reasons, plan.ref));
        } catch (err) {
          const friendly = err instanceof UserError ? err : friendlyDbError(err);
          if (!friendly) log.error("Import row failed", { importId, row: meta.row, error: errorMessage(err) });
          results.push(report(meta, r, "failed", [friendly?.message ?? "Couldn't save this row. Check its values."], plan.ref));
        }
      }
    });
    await onProgress?.(Math.min(start + BATCH, mapped.length), summarise(results));
  }
  return { counts: summarise(results), rows: results, ledgers: ledgerSummary(state) };
}


export const BUYER_MOBILE_REVIEW = "Check buyer mobile in Tally.";

/** With this many bills on a number that has no name yet, it may be the shop's own number. */
export const MAX_NAMELESS_BILLS = 5;

/**
 * One atomic voucher. A connector may correct only rows it previously created.
 * Never overwrite staff-edited customer details, consent or EMI terms.
 *
 * A bill with a mobile number but no buyer name still comes in: on the customer
 * who has that number, or on a new one whose name is added later (SPEC §3.2).
 */
export async function applyConnectedSale(
  tx: DbOrTx, actor: Actor, sourceId: number, sheet: SheetRows,
  mapping: Record<string, string>, previous: number[],
  customerLedger?: { name: string; mobile: string },
): Promise<number[]> {
  const rows = mapRows(sheet.rows, sheet.headers, mapping);
  const candidate = rows.some((row) => normaliseMobile(row.mobile)) ? undefined : customerLedger;
  const state = await loadState(tx, rows, candidate?.mobile);
  // A configured lender can have an alias that looks like a customer name.
  const fallback = candidate && !state.lenderByName.has(lenderKey(candidate.name)) ? candidate.mobile : null;
  const writer = dbWriter(tx, actor, null, sourceId);
  const ids = new Set<number>();
  let customerId: number | undefined;
  for (const [index, row] of rows.entries()) {
    const r = fallback ? { ...row, mobile: fallback } : row;
    const meta = sheet.meta?.[index];
    if (meta?.error || meta?.skip) throw new UserError("Check item quantities and IMEIs in Tally.");
    const plan = planCustomerRow(r, state, true);
    if (plan.outcome === "failed") {
      const why = plan.reasons.join(" ");
      if (/mobile/i.test(why)) throw new UserError(BUYER_MOBILE_REVIEW);
      if (/IMEI/i.test(why)) throw new UserError("Check for an invalid or duplicate IMEI.");
      if (/finance company/i.test(why)) throw new UserError("Check lender aliases in Settings → Lenders and brands.");
      throw new UserError("Check sale details and archived records.");
    }
    const { customer, purchase } = context("customers", r, state);
    const buyer = cleanText(r.name);
    if (buyer && customer?.name && customer.name.trim().toLowerCase() !== buyer.toLowerCase()) {
      throw new UserError("Buyer name differs from the customer on this mobile.");
    }
    if (customer && !customer.name) {
      const others = new Set((state.purchasesByCustomer.get(customer.id) ?? [])
        .filter((p) => !p.archived && !previous.includes(p.id)).map((p) => p.billNo));
      if (!previous.length && others.size >= MAX_NAMELESS_BILLS) {
        throw new UserError(`This mobile number is already on ${MAX_NAMELESS_BILLS} bills without a name, so it may be the shop's own. Correct it in Tally, or add the customer's name in the app.`);
      }
      if (buyer) {
        await fillCustomerName(tx, actor, customer.id, buyer, { tallySourceId: sourceId });
        customer.name = buyer;
      }
    }
    if (!customerId) {
      const create = plan.ops.find((op) => op.type === "createCustomer");
      customerId = customer?.id ?? (create && (await writer.createCustomer(create.values)).id);
    }
    if (!customerId) throw new UserError("Check buyer details.");
    const add = plan.ops.find((op) => op.type === "createPurchase");
    if (add) {
      if (previous.length) throw new UserError("Item identity changed. Reconcile this bill manually.");
      ids.add(await writer.createPurchase(customerId, add.values));
    } else {
      if (!purchase || !previous.includes(purchase.id) || ids.has(purchase.id)) {
        throw new UserError("Purchase already exists or matched another bill. Reconcile manually.");
      }
      const edit = plan.ops.find((op) => op.type === "updatePurchase");
      if (edit) await writer.updatePurchase(purchase.id, edit.changes, purchase);
      ids.add(purchase.id);
    }
  }
  if (previous.some((id) => !ids.has(id))) throw new UserError("Items removed. Reconcile this bill manually.");
  return [...ids];
}
