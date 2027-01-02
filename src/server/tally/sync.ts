import { createHash, randomBytes } from "node:crypto";
import { and, eq, inArray, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { addDays, financialYearStart, todayIST, type PlainDate } from "@/lib/dates";
import { ledgerKind } from "@/lib/import-values";
import { journalIssue, ledgerMatchKey } from "@/lib/payment-split";
import { normaliseMobile } from "@/lib/phone";
import { assertCan, SYSTEM_ACTOR, type Actor } from "../actor";
import { audit, diff } from "../audit";
import type { Db, Tx } from "../db";
import { emiPlans, purchases, tallyJournals, tallyReceipts, tallySources, tallySupplierVouchers, vouchers } from "../db/schema";
import { friendlyDbError, UserError } from "../errors";
import { log } from "../log";
import { autoMap } from "../imports/fields";
import { applyConnectedSale, BUYER_MOBILE_REVIEW } from "../imports/process";
import { flattenTallyBills, parseVariant } from "../imports/tally";
import { purchaseAuditView, setPurchaseArchived } from "../services/purchases";

const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const journalConflict = "Conflicting versions. Re-save the journal in Tally.";
const field = (length: number) => z.string().trim().max(length).refine((s) => !s.includes("\0"));
const companyName = field(200).refine((s) => !!s && !/[\r\n]/.test(s));
const amount = z.number().nonnegative().max(21_000_000).nullable();
const sale = z.strictObject({
  guid: field(128).refine(Boolean),
  revision: z.int().nonnegative(),
  date: z.iso.date(),
  billNo: field(128),
  cancelled: z.boolean(),
  buyer: field(300),
  ledger: field(300),
  address: field(3000),
  narration: field(2000),
  gross: amount,
  items: z.array(z.strictObject({
    name: field(400),
    quantity: z.number().max(100000).nullable(),
    value: amount,
    imeis: z.array(z.string().regex(/^\d{14,17}$/)).max(100),
  })).max(100),
  partyMobile: field(64).optional(),
  partyIsDebtor: z.boolean().optional(),
});
const supplierVoucher = z.strictObject({
  guid: field(128).refine(Boolean),
  revision: z.int().nonnegative(),
  date: z.iso.date(),
  voucherNo: field(128),
  supplierReference: field(128),
  supplier: field(300),
  cancelled: z.boolean(),
  gross: amount,
  items: z.array(z.strictObject({
    name: field(400),
    quantity: z.number().nonnegative().max(100000).nullable(),
    rate: amount,
    value: amount,
    imeis: z.array(z.string().regex(/^\d{14,17}$/)).max(100),
  })).max(150),
});
const journal = z.strictObject({
  guid: field(128).refine(Boolean),
  revision: z.int().nonnegative(),
  date: z.iso.date(),
  voucherNo: field(128),
  cancelled: z.boolean(),
  narration: field(2000),
  // Journals can move far more than one bill; the amount only has to fit in paise.
  entries: z.array(z.strictObject({
    ledger: field(300),
    debit: z.boolean(),
    amount: z.number().nonnegative().max(1e12).nullable(),
  })).max(100),
});
export const batch = z.union([
  z.strictObject({ company: companyName, sales: z.array(sale).max(25) }),
  z.strictObject({ company: companyName, supplierPurchases: z.array(supplierVoucher).max(25) }),
  z.strictObject({ company: companyName, journals: z.array(journal).max(25) }),
]);

const datedRow = z.looseObject({ date: z.iso.date() });

/**
 * The connector has one start date for everything it reads, so it gets the supplier purchase date and
 * also sends sales and journals from before the sales date. Those are dropped here, unread and unsaved.
 *
 * It reads today and yesterday first, then one older day at a time. A voucher from an older day that
 * can't be read is passed over: refusing it would stop the connector at that day on every pass, and hold
 * up the purchases and journals it reads after it. One from today or yesterday is still refused, so the
 * connector's status on the billing PC shows the problem.
 */
export function dropBackfill(source: Pick<Source, "id" | "startDate" | "purchaseStartDate">, payload: unknown, today: PlainDate = todayIST()) {
  const skipped = { unchanged: 0, review: 0 };
  if (typeof payload !== "object" || payload === null) return { payload, skipped };
  const out: Record<string, unknown> = { ...payload };
  const recent = addDays(today, -1);
  const dateOf = (row: unknown) => {
    const dated = datedRow.safeParse(row);
    return dated.success && dated.data.date >= source.purchaseStartDate ? dated.data.date : null;
  };
  for (const [kind, shape] of [["sales", sale], ["journals", journal], ["supplierPurchases", supplierVoucher]] as const) {
    const rows = out[kind];
    if (!Array.isArray(rows)) continue;
    const wanted = kind === "supplierPurchases" ? rows : rows.filter((row) => {
      const date = dateOf(row);
      return date === null || date >= source.startDate;
    });
    skipped.unchanged += rows.length - wanted.length;
    const unreadable: string[] = [];
    out[kind] = wanted.filter((row) => {
      const date = dateOf(row);
      if (date === null || date >= recent || shape.safeParse(row).success) return true;
      unreadable.push(date);
      return false;
    });
    skipped.review += unreadable.length;
    if (unreadable.length) log.warn("Older Tally vouchers couldn't be read", { sourceId: source.id, kind, dates: unreadable.join(", ") });
  }
  return { payload: out, skipped };
}

type Sale = z.infer<typeof sale>;
type Voucher = Omit<Sale, "partyMobile" | "partyIsDebtor">;
type Receipt = typeof tallyReceipts.$inferSelect;
type Source = typeof tallySources.$inferSelect;

export async function pairCompany(db: Db, actor: Actor, company: string, startDate: string) {
  assertCan(actor, "runImports");
  const name = companyName.safeParse(company);
  if (!name.success || !z.iso.date().safeParse(startDate).success || startDate < "2000-01-01" || startDate > todayIST()) {
    throw new UserError("Enter the exact Tally company name and a valid start date through today.");
  }
  const token = randomBytes(32).toString("hex");
  await db.transaction(async (tx) => {
    const purchaseStartDate = financialYearStart(startDate);
    const [row] = await tx.insert(tallySources).values({ company: name.data, startDate, purchaseStartDate, tokenHash: hash(token) })
      .onConflictDoNothing().returning();
    if (!row) throw new UserError("Already connected. Use Replace key for that company.");
    await audit(tx, actor, { action: "tally.paired", entity: "tally_source", entityId: row.id, after: { company: row.company, startDate, purchaseStartDate } });
  });
  return token;
}

/**
 * Where synced sales, and the journals that settle them, start. An earlier date brings older bills in as
 * the connector's daily rotation reaches them, with nothing to install on the billing PC. A later one
 * stops reading older bills and keeps the saved ones.
 */
export async function setSalesStart(db: Db, actor: Actor, id: number, date: string) {
  assertCan(actor, "runImports");
  if (!z.iso.date().safeParse(date).success || date < "2000-01-01") throw new UserError("Enter a valid date.", "salesStart");
  if (date > todayIST()) throw new UserError("Choose today or an earlier date.", "salesStart");
  await db.transaction(async (tx) => {
    const [row] = await tx.select().from(tallySources).where(eq(tallySources.id, id)).for("update");
    if (!row) throw new UserError("Unknown company.");
    if (date === row.startDate) return;
    // Supplier purchases never start after sales.
    const purchaseStartDate = date < row.purchaseStartDate ? date : row.purchaseStartDate;
    await tx.update(tallySources).set({ startDate: date, purchaseStartDate }).where(eq(tallySources.id, id));
    const moved = purchaseStartDate !== row.purchaseStartDate;
    await audit(tx, actor, { action: "tally.sales_start_changed", entity: "tally_source", entityId: id,
      before: { startDate: row.startDate, ...(moved ? { purchaseStartDate: row.purchaseStartDate } : {}) },
      after: { startDate: date, ...(moved ? { purchaseStartDate } : {}) } });
  });
}

export async function setPurchaseStart(db: Db, actor: Actor, id: number, date: string) {
  assertCan(actor, "runImports");
  if (!z.iso.date().safeParse(date).success || date < "2000-01-01") throw new UserError("Enter a valid date.", "purchaseStart");
  await db.transaction(async (tx) => {
    const [row] = await tx.select().from(tallySources).where(eq(tallySources.id, id)).for("update");
    if (!row) throw new UserError("Unknown company.");
    if (date > row.startDate) {
      throw new UserError("Choose the date sales start from, or an earlier one.", "purchaseStart");
    }
    if (date === row.purchaseStartDate) return;
    await tx.update(tallySources).set({ purchaseStartDate: date }).where(eq(tallySources.id, id));
    await audit(tx, actor, { action: "tally.purchase_start_changed", entity: "tally_source", entityId: id,
      before: { purchaseStartDate: row.purchaseStartDate }, after: { purchaseStartDate: date } });
  });
}

export async function changeKey(db: Db, actor: Actor, id: number, revoke: boolean) {
  assertCan(actor, "runImports");
  const token = revoke ? null : randomBytes(32).toString("hex");
  await db.transaction(async (tx) => {
    const [row] = await tx.update(tallySources).set({ tokenHash: token && hash(token), lastSyncAt: null, lastPurchaseSyncAt: null })
      .where(eq(tallySources.id, id)).returning();
    if (!row) throw new UserError("Unknown company.");
    await audit(tx, actor, { action: revoke ? "tally.revoked" : "tally.rekeyed", entity: "tally_source", entityId: id });
  });
  return token;
}

export async function authenticate(db: Db, authorization: string | null) {
  const token = /^Bearer ([a-f0-9]{64})$/.exec(authorization ?? "")?.[1];
  if (!token) return;
  const [row] = await db.select().from(tallySources).where(eq(tallySources.tokenHash, hash(token)));
  return row;
}

function toSheet(v: Voucher) {
  if (!v.billNo || !v.ledger || !v.gross || !v.items.length) throw new UserError("Check invoice number, ledger, total and items in Tally.");
  const seen = new Set<string>();
  const items = v.items.map((item, i) => {
    if (!item.name || !item.quantity || !Number.isInteger(item.quantity) || item.quantity < 0 || item.value === null) {
      throw new UserError("Check item name, quantity and value in Tally.");
    }
    if (!item.imeis.length && (parseVariant(item.name) || /\b(?:phone|mobile|iphone|handset|smartphone)\b/i.test(item.name))) {
      throw new UserError("Phone has no readable IMEI. Check batch or description.");
    }
    for (const imei of item.imeis) {
      if (seen.has(imei)) throw new UserError("Repeated IMEI on this invoice.");
      seen.add(imei);
    }
    return { ...item, row: i + 1, imeis: item.imeis.map((value) => ({ value, row: i + 1 })) };
  });
  return flattenTallyBills([{ ...v, items, gstin: "", row: 1 }]);
}

async function snapshotLinks(tx: Tx, ids: number[]) {
  const rows = await tx.select().from(purchases).where(inArray(purchases.id, ids)).orderBy(purchases.id).for("update");
  return rows.map((p) => ({ id: p.id, hash: hash(JSON.stringify([purchaseAuditView(p), p.archivedAt])) }));
}

async function apply(tx: Tx, sourceId: number, v: Voucher, previous: Receipt["links"], ledgerMobile: string | null) {
  const ids = previous.map((link) => link.id);
  if (ids.length) {
    const links = await snapshotLinks(tx, ids);
    if (links.length !== ids.length || links.some((link, i) => link.hash !== previous[i]!.hash)) {
      throw new UserError("Purchase edited in dashboard. Reconcile manually.");
    }
    const [emi] = await tx.select({ id: emiPlans.id }).from(emiPlans).where(inArray(emiPlans.purchaseId, ids)).limit(1);
    const cards = await tx.select({ cardNo: vouchers.cardNo, status: vouchers.status, usedOn: vouchers.redeemedPurchaseId }).from(vouchers)
      .where(and(ne(vouchers.status, "cancelled"), or(inArray(vouchers.issuePurchaseId, ids), inArray(vouchers.redeemedPurchaseId, ids))));
    if (emi || cards.some((c) => c.usedOn !== null && ids.includes(c.usedOn))) {
      throw new UserError("Linked EMI or reward. Reconcile manually before changing this bill.");
    }
    // Nearly every bill gives a VIP card. What the card is worth depends on the next phone, so this bill can
    // still change, but a cancelled bill's card has to be dealt with first.
    if (v.cancelled && cards.length) {
      const card = cards[0]!;
      throw new UserError(card.status === "redeemed"
        ? `This bill's VIP card ${card.cardNo} has already been used. Reconcile manually.`
        : `Cancel VIP card ${card.cardNo} under Rewards. This bill is cancelled in Tally.`);
    }
  }
  if (v.cancelled) {
    for (const id of ids) await setPurchaseArchived(tx, SYSTEM_ACTOR, id, true);
    return previous;
  }
  const sheet = toSheet(v);
  const saved = await applyConnectedSale(tx, SYSTEM_ACTOR, sourceId, sheet, autoMap("customers", sheet.headers, {}), ids,
    ledgerMobile ? { name: v.ledger, mobile: ledgerMobile } : undefined);
  return snapshotLinks(tx, saved);
}

async function duplicateCode(tx:Tx,sourceId:number,guid:string,no:string,kind:"sales"|"purchases"|"journals"){
 if(!no.trim())return false;
 const table=kind==="sales"?tallyReceipts:kind==="journals"?tallyJournals:tallySupplierVouchers;
 const field=kind==="sales"?tallyReceipts.billNo:kind==="journals"?tallyJournals.voucherNo:tallySupplierVouchers.voucherNo;
 return !!(await tx.execute(sql`SELECT 1 FROM ${table} WHERE source_id=${sourceId} AND guid<>${guid} AND status<>'cancelled'
 AND upper(regexp_replace(${field},'[[:space:]]','','g'))=${no.replace(/\s+/g,"").toUpperCase()} LIMIT 1`)).rowCount;
}
async function accept(tx: Tx, sourceId: number, v: Sale) {
  const [old] = await tx.select().from(tallyReceipts).where(and(
    eq(tallyReceipts.sourceId, sourceId), eq(tallyReceipts.guid, v.guid),
  ));
  const { partyMobile, partyIsDebtor, ...voucher } = v;
  // A ledger can change without a new voucher revision. Keep the existing voucher fingerprint.
  const digest = hash(JSON.stringify(voucher));
  if (old && (old.revision > v.revision || (old.status !== "review" && old.digest === digest))) {
    // Bills synced before the party ledger was kept get it from the same version.
    if (old.digest === digest && old.partyLedger === null && v.ledger) {
      await tx.update(tallyReceipts).set({ partyLedger: v.ledger }).where(eq(tallyReceipts.id, old.id));
    }
    return "unchanged";
  }
  // A connector update can recover a missing buyer mobile without changing the Tally revision.
  const retryBuyerMobile = old?.status === "review" && old.issue === BUYER_MOBILE_REVIEW &&
    old.links.length === 0 && old.billNo === v.billNo && old.saleDate === v.date && !v.cancelled;
  const conflict = old && old.revision === v.revision && old.digest !== digest && !retryBuyerMobile;
  let links = old?.links ?? [];
  let issue: string | null = null;
  try {
    if(!v.cancelled && await duplicateCode(tx,sourceId,v.guid,v.billNo,"sales"))throw new UserError("Duplicate sales bill number. Verify both voucher IDs.");
    if (conflict) throw new UserError("Conflicting versions. Re-save the invoice in Tally.");
    const isCustomerLedger = partyIsDebtor && v.ledger && ledgerKind(v.ledger) === "other" &&
      (!v.buyer || v.buyer.toLowerCase() === v.ledger.toLowerCase());
    const ledgerMobile = isCustomerLedger ? normaliseMobile(partyMobile) : null;
    links = await tx.transaction((sp) => apply(sp, sourceId, voucher, links, ledgerMobile));
  } catch (error) {
    const expected = error instanceof UserError ? error : friendlyDbError(error);
    if (!expected) throw error; // transient errors must not advance the PC's cursor
    issue = expected.message;
  }
  const status = issue ? "review" : v.cancelled ? "cancelled" : "saved";
  // Keep the known version so a second copy of a conflict cannot become the baseline.
  const version = conflict ? old : {
    digest, billNo: v.billNo || old?.billNo || "(missing)", saleDate: v.date, partyLedger: v.ledger || old?.partyLedger || null,
  };
  if (old?.digest === version.digest && old.issue === issue && old.status === status && old.partyLedger === version.partyLedger) return status;
  const values = {
    sourceId, guid: v.guid, revision: v.revision, digest: version.digest,
    billNo: version.billNo, saleDate: version.saleDate, partyLedger: version.partyLedger, links, status, issue,
  } satisfies typeof tallyReceipts.$inferInsert;
  const [receipt] = await tx.insert(tallyReceipts).values(values)
    .onConflictDoUpdate({ target: [tallyReceipts.sourceId, tallyReceipts.guid], set: values }).returning();
  await audit(tx, SYSTEM_ACTOR, { action: "tally." + status, entity: "tally_receipt", entityId: receipt!.id,
    after: { sourceId, revision: v.revision, status, purchases: links.map((l) => l.id) } });
  return status;
}

type SupplierDetails = Pick<typeof tallySupplierVouchers.$inferInsert,
  "status" | "issue" | "voucherNo" | "supplierReference" | "voucherDate" | "supplier" | "invoicePaise" | "items">;

/** What changed on a saved supplier voucher, for the activity log. Items list only the lines and fields that changed. */
function supplierChanges(old: SupplierDetails, next: SupplierDetails) {
  const header = ({ status, issue, voucherNo, supplierReference, voucherDate, supplier, invoicePaise }: SupplierDetails) =>
    ({ status, issue, voucherNo, supplierReference, voucherDate, supplier, invoicePaise });
  // Fields are picked by name: jsonb doesn't keep the order they were saved in.
  const line = (item?: SupplierDetails["items"][number]) => ({
    name: item?.name, quantity: item?.quantity, ratePaise: item?.ratePaise, amountPaise: item?.amountPaise, imeis: item?.imeis,
  });
  const changes = diff(header(old), header(next)) ?? { before: {}, after: {} };
  const lines = Array.from({ length: Math.max(old.items.length, next.items.length) }, (_, i) => ({
    line: i + 1, change: diff(line(old.items[i]), line(next.items[i])),
  })).filter((l) => l.change);
  if (lines.length) {
    changes.before.items = lines.map((l) => ({ line: l.line, ...l.change!.before }));
    changes.after.items = lines.map((l) => ({ line: l.line, ...l.change!.after }));
  }
  return changes;
}

/**
 * Tally is the source and one PC reads it, so the latest read wins even when Tally kept the same
 * revision. Only an older revision is ignored. The activity log keeps what changed.
 */
async function acceptSupplierVoucher(tx: Tx, sourceId: number, v: z.infer<typeof supplierVoucher>) {
  const [old] = await tx.select().from(tallySupplierVouchers).where(and(
    eq(tallySupplierVouchers.sourceId, sourceId), eq(tallySupplierVouchers.guid, v.guid),
  ));
  const digest = hash(JSON.stringify(v));
  if (old && (old.revision > v.revision || (old.digest === digest && old.status !== "review"))) return "unchanged";
  let issue: string | null = null;
  if (!v.cancelled && (!v.voucherNo || !v.supplier || v.gross === null)) {
    issue = "Check supplier, voucher number and total in Tally.";
  } else if (!v.cancelled && (!v.items.length || v.items.some((item) => !item.name || !item.quantity || item.value === null))) {
    issue = "Check item names, quantities and values in Tally.";
  }
  if(!issue && !v.cancelled && await duplicateCode(tx,sourceId,v.guid,v.voucherNo,"purchases"))issue="Duplicate supplier voucher number.";
  const status = issue ? "review" : v.cancelled ? "cancelled" : "saved";
  const paise = (rupees: number | null) => rupees === null ? null : Math.round(rupees * 100);
  const snapshot = {
    digest,
    voucherNo: v.voucherNo || (v.cancelled ? old?.voucherNo ?? "" : ""),
    supplierReference: v.supplierReference || (v.cancelled ? old?.supplierReference ?? null : null),
    voucherDate: v.date,
    supplier: v.supplier || (v.cancelled ? old?.supplier ?? "" : ""),
    invoicePaise: paise(v.gross) ?? (v.cancelled ? old?.invoicePaise ?? null : null),
    items: v.cancelled && !v.items.length ? old?.items ?? [] : v.items.map((i) => ({
      name: i.name, quantity: i.quantity, ratePaise: paise(i.rate), amountPaise: paise(i.value), imeis: i.imeis,
    })),
  };
  if (old?.digest === snapshot.digest && old.issue === issue && old.status === status) return status;
  const values = { ...snapshot, sourceId, guid: v.guid, revision: v.revision, status, issue } satisfies typeof tallySupplierVouchers.$inferInsert;
  const [row] = await tx.insert(tallySupplierVouchers).values(values)
    .onConflictDoUpdate({
      target: [tallySupplierVouchers.sourceId, tallySupplierVouchers.guid], set: { ...values, updatedAt: new Date() },
    }).returning();
  const changes = old && supplierChanges(old, values);
  await audit(tx, SYSTEM_ACTOR, { action: "tally.purchase." + status, entity: "tally_supplier_voucher", entityId: row!.id,
    before: old ? { revision: old.revision, ...changes?.before } : null,
    after: { sourceId, revision: v.revision, status, ...changes?.after } });
  return status;
}

async function acceptJournal(tx: Tx, sourceId: number, v: z.infer<typeof journal>) {
  const [old] = await tx.select().from(tallyJournals).where(and(
    eq(tallyJournals.sourceId, sourceId), eq(tallyJournals.guid, v.guid),
  ));
  const digest = hash(JSON.stringify(v));
  if (old && (old.revision > v.revision || (old.digest === digest
    && (old.status !== "review" || old.issue === journalConflict)))) return "unchanged";
  const conflict = old && old.revision === v.revision && old.digest !== digest;
  const entries = v.entries.map((e) => ({
    ledger: e.ledger, debit: e.debit, amountPaise: e.amount === null ? Number.NaN : Math.round(e.amount * 100),
  }));
  const issue = conflict ? journalConflict : v.cancelled ? null : journalIssue(entries);
  const status = issue ? "review" : v.cancelled ? "cancelled" : "saved";
  const kept = entries.filter((e) => Number.isSafeInteger(e.amountPaise));
  const snapshot = conflict ? {
    digest: old.digest, voucherNo: old.voucherNo, voucherDate: old.voucherDate, narration: old.narration,
    entries: old.entries, ledgers: old.ledgers,
  } : v.cancelled && !v.entries.length && old ? {
    digest, voucherNo: v.voucherNo || old.voucherNo, voucherDate: v.date, narration: old.narration,
    entries: old.entries, ledgers: old.ledgers,
  } : {
    digest, voucherNo: v.voucherNo, voucherDate: v.date, narration: v.narration,
    entries: kept, ledgers: [...new Set(kept.map((e) => ledgerMatchKey(e.ledger)).filter(Boolean))],
  };
  if (old?.digest === snapshot.digest && old.issue === issue && old.status === status) return status;
  const values = { ...snapshot, sourceId, guid: v.guid, revision: v.revision, status, issue } satisfies typeof tallyJournals.$inferInsert;
  const [row] = await tx.insert(tallyJournals).values(values)
    .onConflictDoUpdate({ target: [tallyJournals.sourceId, tallyJournals.guid], set: { ...values, updatedAt: new Date() } })
    .returning();
  await audit(tx, SYSTEM_ACTOR, { action: "tally.journal." + status, entity: "tally_journal", entityId: row!.id,
    after: { sourceId, revision: v.revision, status } });
  return status;
}

export async function receive(db: Db, source: Source, payload: z.infer<typeof batch>) {
  return db.transaction(async (tx) => {
    // Serialize replays, corrections and revocation per company.
    const [current] = await tx.select().from(tallySources).where(eq(tallySources.id, source.id)).for("update");
    if (!current?.tokenHash || current.tokenHash !== source.tokenHash) return null;
    const today = todayIST();
    const vouchers = "sales" in payload ? payload.sales : "journals" in payload ? payload.journals : payload.supplierPurchases;
    const start = "supplierPurchases" in payload ? current.purchaseStartDate : current.startDate;
    if (payload.company !== current.company || vouchers.some((v) => v.date < start || v.date > today)) {
      throw new UserError("Wrong company or date range.");
    }
    const counts = { saved: 0, cancelled: 0, review: 0, unchanged: 0 };
    if ("sales" in payload) {
      for (const v of payload.sales) counts[await accept(tx, source.id, v)]++;
      await tx.update(tallySources).set({ lastSyncAt: new Date() }).where(eq(tallySources.id, source.id));
    } else if ("journals" in payload) {
      for (const v of payload.journals) counts[await acceptJournal(tx, source.id, v)]++;
      await tx.update(tallySources).set({ lastJournalSyncAt: new Date() }).where(eq(tallySources.id, source.id));
    } else {
      for (const v of payload.supplierPurchases) counts[await acceptSupplierVoucher(tx, source.id, v)]++;
      await tx.update(tallySources).set({ lastPurchaseSyncAt: new Date() }).where(eq(tallySources.id, source.id));
    }
    return counts;
  });
}

// Recheck both identities while holding the same source lock as the regular receiver.
// Never replay an existing voucher, a cancellation or a changed sale in the historical import.
export async function commitStaged(db:Db,actor:Actor,run:string,retry=false){
 assertCan(actor,"runImports");
 return db.transaction(async tx=>{
 const source=(await tx.execute(sql`SELECT s.id FROM tally_sources s JOIN tally_audit_runs r ON s.id=r.source_id
 WHERE s.token_hash IS NOT NULL AND r.id=${run} AND r.cursor_day>r.last_day AND r.requested_by=${actor.id}
 AND NOT EXISTS(SELECT 1 FROM tally_audit_runs x WHERE x.source_id=s.id AND x.requested_at>r.requested_at)
 FOR UPDATE OF s,r`)).rows[0];
 if(!source)throw new UserError("Scan not ready");
 const id=Number(source.id);
 const list=await tx.execute(sql`SELECT a.kind,a.guid,a.number,a.body,
 (SELECT count(*) FROM tally_audit_rows b WHERE b.run_id=a.run_id AND b.kind=a.kind AND b.number=a.number) AS copies
 FROM tally_audit_rows a WHERE a.run_id=${run} AND ${retry?sql`a.result='Failed'`:sql`a.result IS NULL`}
 ORDER BY a.day,a.kind,a.guid LIMIT 50 FOR UPDATE`);
 for(const row of list.rows){
 const kind=String(row.kind),guid=String(row.guid),no=String(row.number);
 const raw={...(row.body as Record<string,unknown>)};
 delete raw.auditLines;delete raw.effectiveDate;
 let result:string;
 try{
 result=await tx.transaction(async sp=>{
 if(kind==="credits"||kind==="debits")return "Return review";
 if(raw.cancelled)return "Cancelled";
 if(!no)return "Needs review · missing number";
 if(Number(row.copies)>1)return "Duplicate";
 const table=kind==="sales"?tallyReceipts:kind==="journals"?tallyJournals:tallySupplierVouchers;
 const field=kind==="sales"?tallyReceipts.billNo:kind==="journals"?tallyJournals.voucherNo:tallySupplierVouchers.voucherNo;
 const existing=(await sp.execute(sql`SELECT guid,status,issue FROM ${table} WHERE source_id=${id} AND
 (guid=${guid} OR upper(regexp_replace(${field},'[[:space:]]','','g'))=${no})`)).rows;
 if(existing.some(x=>x.guid!==guid))return "Duplicate";
 if(existing.length)return existing[0]?.status==="review"?"Needs review · "+existing[0]?.issue:"Skipped · already recorded";
 if(kind==="sales"){
 if((await sp.execute(sql`SELECT 1 FROM purchases WHERE upper(regexp_replace(bill_no,'[[:space:]]','','g'))=${no} LIMIT 1`)).rowCount)return "Duplicate";
 if((await sp.execute(sql`SELECT 1 FROM tally_audit_rows WHERE run_id=${run} AND kind='credits' AND upper(regexp_replace(body->>'reference','[[:space:]]','','g'))=${no} LIMIT 1`)).rowCount)return "Needs review · credit reference";
 }
 const state=kind==="sales"?await accept(sp,id,sale.parse(raw)):kind==="journals"?await acceptJournal(sp,id,journal.parse(raw)):await acceptSupplierVoucher(sp,id,supplierVoucher.parse(raw));
 if(state==="review"){
 const cause=(await sp.execute(sql`SELECT issue FROM ${table} WHERE source_id=${id} AND guid=${guid}`)).rows[0];
 return "Needs review · "+cause?.issue;
 }
 return state==="saved"?"Imported":"Skipped";
 });
 }catch{result="Failed"}
 await tx.execute(sql`UPDATE tally_audit_rows SET result=${result} WHERE run_id=${run} AND kind=${kind} AND guid=${guid}`);
 }
 await audit(tx,actor,{action:"tally.historical_commit",entity:"tally_source",entityId:id,after:{run,processed:list.rows.length,retry}});
 });
}
