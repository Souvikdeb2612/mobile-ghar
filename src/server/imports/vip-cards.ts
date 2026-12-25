/**
 * The shop's VIP card register (SPEC §3.8): one pre-printed card per row, with
 * the customer and bill it was given to. It brings the cards given out before
 * the shop stopped keeping the sheet into the app, with their own issue dates.
 *
 * A card is only put on a bill that is already in the app, because a voucher
 * belongs to a purchase. A row is matched by its bill number, with the mobile
 * number or the name agreeing. Staff often typed the card number, or nothing,
 * as the bill number, so a row can also be matched by mobile number, name and
 * issue date, but only when nothing else could be meant: a card on the wrong
 * bill would give one customer's reward to another.
 *
 * A customer from a Tally bill without a buyer name gets the sheet's name when
 * the mobile number agrees. A name already in the app is never changed.
 *
 * As in ./process.ts, the dry run and the import plan rows the same way, and
 * the import writes each row in its own savepoint.
 */
import { inArray, type SQL } from "drizzle-orm";
import { formatPlainDate, istToUtc, todayIST, type PlainDate } from "@/lib/dates";
import { cellText, parseFlexibleDate, parseYesNo, type Cell } from "@/lib/import-values";
import { formatPaise, parseRupeesToPaise } from "@/lib/money";
import { normaliseMobile } from "@/lib/phone";
import type { Slab } from "@/lib/slabs";
import { cleanText, normaliseCode } from "@/lib/utils";
import { redeemReward, voucherExpiryDate } from "@/lib/vouchers";
import type { Actor } from "../actor";
import { auditMany } from "../audit";
import type { Db, DbOrTx } from "../db";
import { customers, purchases, vouchers, type ImportCounts, type ImportReportRow } from "../db/schema";
import { friendlyDbError, UserError } from "../errors";
import { errorMessage, log } from "../log";
import { fillCustomerName } from "../services/customers";
import { activeSlabs, normaliseCardNo } from "../services/vouchers";
import { getSetting } from "../settings";
import { GIVEN_OUT_FIELDS } from "./fields";
import { chunk, mapRows, metaFor, report, summarise, type ProcessResult, type SheetRows } from "./process";

type Row = Record<string, Cell>;
type CustomerRow = { id: number; name: string | null; mobile: string; altMobile: string | null; archived: boolean };
type PurchaseRow = { id: number; customerId: number; billNo: string; purchaseDate: PlainDate; isPhone: boolean; amountPaise: number; archived: boolean };
/** A card already on a bill, in the app or from an earlier row (`row`) of this sheet. */
type CardOnBill = { cardNo: string; customerId: number; billNo: string; status: string; row?: number };

type State = {
  customerById: Map<number, CustomerRow>;
  customerByMobile: Map<string, CustomerRow>;
  purchasesByBill: Map<string, PurchaseRow[]>;
  purchasesByCustomer: Map<number, PurchaseRow[]>;
  cards: Map<string, CardOnBill>;
  cardByBill: Map<string, CardOnBill>;
  /** Cards the admin cancelled, with their bills, so uploading the sheet again doesn't bring them back. */
  cancelled: Set<string>;
  /** Bill numbers in the sheet, and how many cards it has for each mobile number and issue date. */
  billsInSheet: Map<string, number>;
  cardsByMobileAndDate: Map<string, number>;
  slabs: Slab[];
  validityMonths: number;
  today: PlainDate;
};

type Card = {
  cardNo: string;
  purchase: PurchaseRow;
  issuedOn: PlainDate;
  used: { purchase: PurchaseRow; on: PlainDate; pricePaise: number; rewardPaise: number } | null;
};
/** The sheet's name for a customer who has none in the app. */
type AddName = { customer: CustomerRow; name: string };
type Plan =
  | { outcome: "new"; reasons: string[]; card: Card; addName?: AddName }
  | { outcome: "updated"; reasons: string[]; addName: AddName }
  | { outcome: "skipped" | "failed"; reasons: string[] };

const text = (r: Row, key: string) => cellText(r[key] ?? null);
const billKey = (customerId: number, billNo: string) => `${customerId}|${billNo}`;
const mobileDateKey = (mobile: string, date: string) => `${mobile}|${date}`;
const cancelledKey = (cardNo: string, customerId: number, billNo: string) => `${cardNo}|${billKey(customerId, billNo)}`;
const push = <K, V>(map: Map<K, V[]>, key: K, value: V) => map.set(key, [...(map.get(key) ?? []), value]);

const words = (name: string) => new Set(name.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim().split(" ").filter(Boolean));

/** The same name, or one with a middle name or title the other leaves out ("Test Kumar Das", "Test Das"). */
export function sameName(a: string | null, b: string | null): boolean {
  if (!a || !b) return false;
  const [short, long] = [words(a), words(b)].sort((x, y) => x.size - y.size) as [Set<string>, Set<string>];
  if (short.size === 0 || ![...short].every((w) => long.has(w))) return false;
  return short.size === long.size || short.size >= 2;
}

async function loadState(db: DbOrTx, rows: Row[]): Promise<State> {
  const state: State = {
    customerById: new Map(),
    customerByMobile: new Map(),
    purchasesByBill: new Map(),
    purchasesByCustomer: new Map(),
    cards: new Map(),
    cardByBill: new Map(),
    cancelled: new Set(),
    billsInSheet: new Map(),
    cardsByMobileAndDate: new Map(),
    slabs: await activeSlabs(db),
    validityMonths: (await getSetting(db, "rewards")).validityMonths,
    today: todayIST(),
  };
  const mobiles = new Set<string>();
  const bills = new Set<string>();
  const cards = new Set<string>();
  for (const r of rows) {
    const mobile = normaliseMobile(r.mobile);
    const bill = normaliseCode(r.billNo);
    const redeemBill = normaliseCode(r.redeemBillNo);
    const card = normaliseCode(r.cardNo);
    const date = parseFlexibleDate(r.issueDate ?? null);
    if (mobile) mobiles.add(mobile);
    if (bill) {
      bills.add(bill);
      state.billsInSheet.set(bill, (state.billsInSheet.get(bill) ?? 0) + 1);
    }
    if (redeemBill) bills.add(redeemBill);
    if (card) cards.add(card);
    if (mobile && date) {
      const key = mobileDateKey(mobile, date);
      state.cardsByMobileAndDate.set(key, (state.cardsByMobileAndDate.get(key) ?? 0) + 1);
    }
  }

  const customerColumns = { id: customers.id, name: customers.name, mobile: customers.mobile, altMobile: customers.altMobile, archivedAt: customers.archivedAt };
  const addCustomers = (list: Array<Omit<CustomerRow, "archived"> & { archivedAt: Date | null }>) => {
    for (const { archivedAt, ...c } of list) {
      const row = { ...c, archived: Boolean(archivedAt) };
      state.customerById.set(c.id, row);
      state.customerByMobile.set(c.mobile, row);
    }
  };
  for (const part of chunk([...mobiles])) addCustomers(await db.select(customerColumns).from(customers).where(inArray(customers.mobile, part)));

  const seen = new Set<number>();
  const addPurchases = async (where: SQL) => {
    const found = await db
      .select({
        id: purchases.id,
        customerId: purchases.customerId,
        billNo: purchases.billNo,
        purchaseDate: purchases.purchaseDate,
        isPhone: purchases.isPhone,
        amountPaise: purchases.amountPaise,
        archivedAt: purchases.archivedAt,
      })
      .from(purchases)
      .where(where)
      .orderBy(purchases.id);
    for (const { archivedAt, ...p } of found) {
      if (seen.has(p.id)) continue;
      seen.add(p.id);
      const row = { ...p, archived: Boolean(archivedAt) };
      push(state.purchasesByBill, p.billNo, row);
      push(state.purchasesByCustomer, p.customerId, row);
    }
  };
  for (const part of chunk([...bills])) await addPurchases(inArray(purchases.billNo, part));
  for (const part of chunk([...state.customerById.keys()])) await addPurchases(inArray(purchases.customerId, part));
  const others = [...state.purchasesByCustomer.keys()].filter((id) => !state.customerById.has(id));
  for (const part of chunk(others)) addCustomers(await db.select(customerColumns).from(customers).where(inArray(customers.id, part)));

  const addCards = async (where: SQL) => {
    const found = await db
      .select({ cardNo: vouchers.cardNo, customerId: vouchers.customerId, billNo: vouchers.issueBillNo, status: vouchers.status })
      .from(vouchers)
      .where(where);
    for (const c of found) {
      if (c.status === "cancelled") state.cancelled.add(cancelledKey(c.cardNo, c.customerId, c.billNo));
      else remember(state, c);
    }
  };
  for (const part of chunk([...cards])) await addCards(inArray(vouchers.cardNo, part));
  for (const part of chunk([...state.customerById.keys()])) await addCards(inArray(vouchers.customerId, part));
  return state;
}

function remember(state: State, card: CardOnBill) {
  state.cards.set(card.cardNo, card);
  state.cardByBill.set(billKey(card.customerId, card.billNo), card);
}

/** The bill's item the card goes on: a phone if there is one, then the dearest. */
const mainItem = (items: PurchaseRow[]) => [...items].sort((a, b) => Number(b.isPhone) - Number(a.isPhone) || b.amountPaise - a.amountPaise || a.id - b.id)[0]!;

/** Finds the bill a card was given with. A note says when it wasn't simply the bill number and mobile number. */
function findBill(r: Row, state: State, issuedOn: PlainDate): { purchase: PurchaseRow; note?: string } | { problem: string } {
  const typed = text(r, "billNo");
  const billNo = normaliseCode(r.billNo);
  const mobile = normaliseMobile(r.mobile);
  const name = text(r, "name");
  const onBill = billNo ? (state.purchasesByBill.get(billNo) ?? []) : [];
  const owned = (test: (c: CustomerRow) => boolean) => onBill.filter((p) => !p.archived && test(state.customerById.get(p.customerId)!));

  const byMobile = mobile ? owned((c) => c.mobile === mobile || c.altMobile === mobile) : [];
  if (byMobile.length) return { purchase: mainItem(byMobile) };
  const byName = owned((c) => sameName(c.name, name));
  if (new Set(byName.map((p) => p.customerId)).size === 1) {
    return { purchase: mainItem(byName), note: "The mobile number differs from the customer's in the app, so the card was matched by bill number and name." };
  }

  const wrong = !billNo
    ? "The bill number is missing."
    : onBill.length === 0
      ? `Bill "${typed}" isn't in the app.`
      : onBill.every((p) => p.archived)
        ? `Bill "${typed}" is archived in the app.`
        : onBill.some((p) => !p.archived && !state.customerById.get(p.customerId)?.name)
          ? `Bill "${typed}" has a different mobile number in the app, and no name to check.`
          : `Bill "${typed}" belongs to another customer in the app.`;
  const fix = "Correct the sheet, or add the bill to the app, then upload the sheet again.";
  const customer = mobile ? state.customerByMobile.get(mobile) : undefined;
  if (!customer) return { problem: `${wrong} ${mobile ? "No customer has this mobile number" : "The mobile number isn't valid"}, so the bill can't be found that way either. ${fix}` };

  const sameDay = (state.purchasesByCustomer.get(customer.id) ?? []).filter((p) => !p.archived && p.purchaseDate === issuedOn);
  const found = [...new Set(sameDay.map((p) => p.billNo))];
  if (found.length === 0) return { problem: `${wrong} The customer with this mobile number has no bill dated ${formatPlainDate(issuedOn)}. ${fix}` };
  if (found.length > 1) return { problem: `${wrong} The customer has ${found.length} bills dated ${formatPlainDate(issuedOn)}: ${found.join(", ")}. Put the right one in the sheet, then upload it again.` };
  const only = found[0]!;
  // Families share a number, and one of their bills may not be in the app yet.
  const unsure =
    state.cardsByMobileAndDate.get(mobileDateKey(mobile!, issuedOn))! > 1
      ? "the sheet has more than one card for this mobile number on that date"
      : state.billsInSheet.has(only)
        ? "another row has that bill"
        : customer.name && !sameName(customer.name, name)
          ? "the name in the app is different"
          : null;
  if (unsure) return { problem: `${wrong} It may be bill ${only}, but ${unsure}. Put the right bill number in the sheet, then upload it again.` };
  return { purchase: mainItem(sameDay), note: `${wrong} Matched to bill ${only} by mobile number${customer.name ? ", name" : ""} and date.` };
}

/** The sheet's name, if this customer has none and the row's mobile number is theirs. */
function nameToAdd(r: Row, customer: CustomerRow | undefined): AddName | undefined {
  const name = cleanText(r.name);
  const mobile = normaliseMobile(r.mobile);
  if (!customer || customer.name || customer.archived || !name || !/\p{L}/u.test(name) || !mobile) return;
  return customer.mobile === mobile || customer.altMobile === mobile ? { customer, name } : undefined;
}
const NAME_ADDED = "The customer had no name in the app, so the sheet's name is added.";

/** Where a card marked as redeemed was used. */
function readUse(r: Row, state: State, earned: PurchaseRow, issuedOn: PlainDate): { used: NonNullable<Card["used"]> } | { problems: string[] } {
  const billNo = normaliseCode(r.redeemBillNo);
  const pricePaise = parseRupeesToPaise(r.nextPrice);
  const reward = redeemReward(null, pricePaise, state.slabs);
  const problems: string[] = [];
  if (reward.problem !== undefined) problems.push(pricePaise === null ? "The card is marked as redeemed, but its next phone price is missing or isn't an amount." : reward.problem);

  let on = parseFlexibleDate(r.redeemDate ?? null);
  if (text(r, "redeemDate") && !on) problems.push("The redeem date isn't a date.");
  let purchase: PurchaseRow | undefined;
  if (!billNo) {
    problems.push("The card is marked as redeemed, but the bill it was used on is missing. Add it to the sheet, then upload it again.");
  } else {
    const items = (state.purchasesByBill.get(billNo) ?? []).filter((p) => !p.archived);
    const own = items.filter((p) => p.customerId === earned.customerId);
    if (own.length) purchase = mainItem(own);
    else if (new Set(items.map((p) => p.customerId)).size === 1) purchase = mainItem(items);
    if (!purchase) problems.push(items.length ? `Redemption bill ${billNo} is on several customers in the app, so the right one isn't clear.` : `Redemption bill ${billNo} isn't in the app.`);
    else if (purchase.id === earned.id || (purchase.customerId === earned.customerId && purchase.billNo === earned.billNo)) problems.push("The redemption bill is the bill the card was given with.");
  }
  if (purchase) {
    on ??= purchase.purchaseDate;
    if (on < issuedOn) problems.push("The card was redeemed before it was issued. Check the dates.");
    else if (on > state.today) problems.push("The redeem date is in the future.");
  }
  if (problems.length || !purchase || !on || pricePaise === null || reward.rewardPaise === undefined) return { problems };
  return { used: { purchase, on, pricePaise, rewardPaise: reward.rewardPaise } };
}

function planRow(r: Row, state: State): Plan {
  const failed = (...reasons: string[]): Plan => ({ outcome: "failed", reasons });
  if (GIVEN_OUT_FIELDS.every((k) => text(r, k) === "")) return { outcome: "skipped", reasons: ["This card hasn't been given out."] };

  let cardNo: string;
  try {
    cardNo = normaliseCardNo(text(r, "cardNo"));
  } catch {
    return failed("The card number is missing or isn't valid.");
  }
  const redeemed = parseYesNo(r.redeemed ?? null);
  const known = state.cards.get(cardNo);
  if (known?.row) return failed(`Card ${cardNo} is also on row ${known.row}.`);
  if (known) {
    const customer = state.customerById.get(known.customerId);
    const same = known.billNo === normaliseCode(r.billNo) || (customer && (customer.mobile === normaliseMobile(r.mobile) || sameName(customer.name, text(r, "name"))));
    if (!same) return failed(`Card ${cardNo} is already in the app for another customer, on bill ${known.billNo}.`);
    const note = redeemed && known.status !== "redeemed" ? ["The sheet says it was redeemed, but the app doesn't. Record that under Rewards → Redeem voucher."] : [];
    const addName = nameToAdd(r, customer);
    if (addName) return { outcome: "updated", reasons: ["Already in the app.", NAME_ADDED, ...note], addName };
    return { outcome: "skipped", reasons: ["Already in the app.", ...note] };
  }

  const issuedOn = parseFlexibleDate(r.issueDate ?? null);
  if (!issuedOn) return failed(text(r, "issueDate") ? "The issue date isn't a date." : "The issue date is missing.");
  if (issuedOn > state.today) return failed("The issue date is in the future.");

  const found = findBill(r, state, issuedOn);
  if ("problem" in found) return failed(found.problem);
  const { purchase, note } = found;
  if (state.customerById.get(purchase.customerId)?.archived) return failed("This customer's record is archived. Restore it before importing.");
  if (state.cancelled.has(cancelledKey(cardNo, purchase.customerId, purchase.billNo))) {
    return { outcome: "skipped", reasons: ["This card was cancelled in the app. To use it again, issue it from the customer's page."] };
  }
  const onBill = state.cardByBill.get(billKey(purchase.customerId, purchase.billNo));
  if (onBill) return failed(`Bill ${purchase.billNo} already has card ${onBill.cardNo}${onBill.row ? ` (row ${onBill.row})` : ""}. A bill gives one card.`);

  const reasons = note ? [note] : [];
  let used: Card["used"] = null;
  if (redeemed) {
    const use = readUse(r, state, purchase, issuedOn);
    if ("problems" in use) return failed(...use.problems);
    used = use.used;
    reasons.push(`Marked used on bill ${used.purchase.billNo}, for ${formatPaise(used.rewardPaise)}.`);
  } else if (redeemed === null && text(r, "redeemed")) {
    return failed(`"${text(r, "redeemed")}" in the redeemed column should be Yes or No.`);
  } else if (text(r, "redeemBillNo")) {
    return failed("There's a redemption bill, but the card isn't marked as redeemed. Correct one of them.");
  }
  const addName = nameToAdd(r, state.customerById.get(purchase.customerId));
  if (addName) reasons.push(NAME_ADDED);
  return { outcome: "new", reasons, card: { cardNo, purchase, issuedOn, used }, addName };
}

/** The sheet has dates without times, so noon stands in; the app shows only the date (nobody is recorded as issuing it). */
const noon = (date: PlainDate) => istToUtc(date, "12:00");

async function write(tx: DbOrTx, actor: Actor, importId: number, card: Card, validityMonths: number): Promise<void> {
  const { cardNo, purchase, issuedOn, used } = card;
  const expiresOn = voucherExpiryDate(issuedOn, validityMonths);
  const [row] = await tx
    .insert(vouchers)
    .values({
      customerId: purchase.customerId,
      issuePurchaseId: purchase.id,
      issueBillNo: purchase.billNo,
      cardNo,
      issuedAt: noon(issuedOn),
      expiresOn,
      ...(used
        ? { status: "redeemed" as const, amountPaise: used.rewardPaise, redeemPricePaise: used.pricePaise, redeemedPurchaseId: used.purchase.id, redeemedAt: noon(used.on) }
        : { status: "active" as const }),
    })
    .returning({ id: vouchers.id });
  const entry = { entity: "voucher", entityId: row!.id, customerId: purchase.customerId };
  await auditMany(tx, actor, [
    { action: "voucher.issued", ...entry, after: { cardNo, billNo: purchase.billNo, purchaseAmountPaise: purchase.amountPaise, issuedOn, expiresOn, importId } },
    ...(used
      ? [
          {
            action: "voucher.redeemed",
            ...entry,
            before: { status: "active" },
            after: { status: "redeemed", cardNo, amountPaise: used.rewardPaise, redeemPricePaise: used.pricePaise, redeemedBillNo: used.purchase.billNo, redeemedOn: used.on, importId },
          },
        ]
      : []),
  ]);
}

/** So later rows see what this one did. */
function keep(state: State, plan: Exclude<Plan, { outcome: "skipped" | "failed" }>, row: number) {
  if (plan.addName) plan.addName.customer.name = plan.addName.name;
  if (plan.outcome !== "new") return;
  const { card } = plan;
  remember(state, { cardNo: card.cardNo, customerId: card.purchase.customerId, billNo: card.purchase.billNo, status: card.used ? "redeemed" : "active", row });
}

/** The dry run: nothing is written. */
export async function dryRunVipCards(db: DbOrTx, sheet: SheetRows, mapping: Record<string, string>): Promise<ProcessResult> {
  const rows = mapRows(sheet.rows, sheet.headers, mapping);
  const state = await loadState(db, rows);
  const results = rows.map((r, i): ImportReportRow => {
    const meta = metaFor(sheet, i);
    const plan = planRow(r, state);
    if (plan.outcome === "new" || plan.outcome === "updated") keep(state, plan, meta.row);
    return report(meta, r, plan.outcome, plan.reasons, normaliseCode(r.cardNo) ?? undefined);
  });
  return { counts: summarise(results), rows: results, ledgers: [] };
}

/** The import: each card is written in its own savepoint, in batches. */
export async function executeVipCards(
  db: Db,
  actor: Actor,
  importId: number,
  sheet: SheetRows,
  mapping: Record<string, string>,
  onProgress?: (done: number, counts: ImportCounts) => Promise<void>,
): Promise<ProcessResult> {
  const rows = mapRows(sheet.rows, sheet.headers, mapping);
  const state = await loadState(db, rows);
  const results: ImportReportRow[] = [];
  const BATCH = 200;
  for (let start = 0; start < rows.length; start += BATCH) {
    const end = Math.min(start + BATCH, rows.length);
    await db.transaction(async (tx) => {
      for (let i = start; i < end; i++) {
        const r = rows[i]!;
        const meta = metaFor(sheet, i);
        const ref = normaliseCode(r.cardNo) ?? undefined;
        const plan = planRow(r, state);
        if (plan.outcome !== "new" && plan.outcome !== "updated") {
          results.push(report(meta, r, plan.outcome, plan.reasons, ref));
          continue;
        }
        try {
          await tx.transaction(async (sp) => {
            if (plan.addName) await fillCustomerName(sp, actor, plan.addName.customer.id, plan.addName.name, { importId });
            if (plan.outcome === "new") await write(sp, actor, importId, plan.card, state.validityMonths);
          });
          keep(state, plan, meta.row);
          results.push(report(meta, r, plan.outcome, plan.reasons, ref));
        } catch (err) {
          // Staff may have issued this card, or one for this bill, since the import started.
          const friendly = err instanceof UserError ? err : friendlyDbError(err);
          if (!friendly) log.error("Import row failed", { importId, row: meta.row, error: errorMessage(err) });
          results.push(report(meta, r, "failed", [friendly?.message ?? "Couldn't save this row. Check its values."], ref));
        }
      }
    });
    await onProgress?.(end, summarise(results));
  }
  return { counts: summarise(results), rows: results, ledgers: [] };
}
