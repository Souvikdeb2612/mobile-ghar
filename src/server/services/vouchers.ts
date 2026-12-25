/**
 * VIP vouchers (SPEC §3.5). Issuing and redeeming lock the rows they depend
 * on inside one transaction, and partial unique indexes back this up, so a
 * voucher can't be issued twice for a bill or used twice.
 */
import { and, asc, count, desc, eq, gte, lt, lte, ne, sql, type SQL } from "drizzle-orm";
import { addDays, istDateOf, todayIST } from "@/lib/dates";
import { normaliseCode } from "@/lib/utils";
import {
  effectiveVoucherStatus,
  issueProblem,
  redeemPriceProblem,
  redeemProblem,
  redeemReward,
  voucherExpiryDate,
  type VoucherStatus,
} from "@/lib/vouchers";
import { assertCan, SYSTEM_ACTOR, type Actor } from "../actor";
import { audit, auditMany } from "../audit";
import type { Db, DbOrTx } from "../db";
import { ref } from "../db/sql";
import { brands, customers, purchases, rewardSlabs, vouchers } from "../db/schema";
import { NotFoundError, UserError } from "../errors";
import { getSetting } from "../settings";

export type Voucher = typeof vouchers.$inferSelect;

const CARD_PATTERN = /^[A-Z0-9][A-Z0-9/-]{2,29}$/;

export function normaliseCardNo(raw: string): string {
  const card = normaliseCode(raw) ?? "";
  if (!CARD_PATTERN.test(card)) {
    throw new UserError("Enter the card number printed on the voucher card (letters, numbers, - or /).", "cardNo");
  }
  return card;
}

export async function activeSlabs(db: DbOrTx) {
  return db.select().from(rewardSlabs).where(eq(rewardSlabs.active, true)).orderBy(asc(rewardSlabs.minPaise));
}

/** What issuing a VIP card for this purchase would do, for the issue page. */
export async function voucherQuote(db: DbOrTx, purchaseId: number) {
  const [row] = await db
    .select({ purchase: purchases, customer: customers, brandName: brands.name })
    .from(purchases)
    .innerJoin(customers, eq(customers.id, purchases.customerId))
    .leftJoin(brands, eq(brands.id, purchases.brandId))
    .where(eq(purchases.id, purchaseId));
  if (!row) return null;
  const rewards = await getSetting(db, "rewards");
  const [existing] = await db
    .select({ id: vouchers.id, cardNo: vouchers.cardNo })
    .from(vouchers)
    .where(
      and(
        eq(vouchers.customerId, row.purchase.customerId),
        eq(vouchers.issueBillNo, row.purchase.billNo),
        ne(vouchers.status, "cancelled"),
      ),
    );
  const problem = issueProblem(
    { paymentType: row.purchase.paymentType, archived: Boolean(row.purchase.archivedAt || row.customer.archivedAt) },
    { financePurchasesEarn: rewards.financePurchasesEarn, billAlreadyHasVoucher: Boolean(existing) },
  );
  const today = todayIST();
  return {
    ...row,
    slabs: await activeSlabs(db),
    existingVoucher: existing ?? null,
    problem,
    expiresOn: voucherExpiryDate(today, rewards.validityMonths),
    validityMonths: rewards.validityMonths,
  };
}

export async function issueVoucher(
  db: Db,
  actor: Actor,
  input: { purchaseId: number; cardNo: string },
): Promise<number> {
  assertCan(actor, "issueRedeemVouchers");
  const cardNo = normaliseCardNo(input.cardNo);
  return db.transaction(async (tx) => {
    // Lock the purchase so two people can't issue for the same bill at once.
    const [purchase] = await tx.select().from(purchases).where(eq(purchases.id, input.purchaseId)).for("update");
    if (!purchase) throw new NotFoundError("That purchase doesn't exist.");
    const [customer] = await tx.select().from(customers).where(eq(customers.id, purchase.customerId));
    const rewards = await getSetting(tx, "rewards");
    const [existing] = await tx
      .select({ id: vouchers.id })
      .from(vouchers)
      .where(
        and(eq(vouchers.customerId, purchase.customerId), eq(vouchers.issueBillNo, purchase.billNo), ne(vouchers.status, "cancelled")),
      );
    const problem = issueProblem(
      { paymentType: purchase.paymentType, archived: Boolean(purchase.archivedAt || customer?.archivedAt) },
      { financePurchasesEarn: rewards.financePurchasesEarn, billAlreadyHasVoucher: Boolean(existing) },
    );
    if (problem) throw new UserError(problem);

    const [cardInUse] = await tx
      .select({ id: vouchers.id })
      .from(vouchers)
      .where(and(eq(vouchers.cardNo, cardNo), ne(vouchers.status, "cancelled")));
    if (cardInUse) throw new UserError("This card number is already on another voucher.", "cardNo");

    const now = new Date();
    const expiresOn = voucherExpiryDate(istDateOf(now), rewards.validityMonths);
    const [row] = await tx
      .insert(vouchers)
      .values({
        customerId: purchase.customerId,
        issuePurchaseId: purchase.id,
        issueBillNo: purchase.billNo,
        cardNo,
        issuedAt: now,
        expiresOn,
        status: "active",
        issuedBy: actor.id,
      })
      .returning();
    await audit(tx, actor, {
      action: "voucher.issued",
      entity: "voucher",
      entityId: row!.id,
      customerId: purchase.customerId,
      after: {
        cardNo,
        billNo: purchase.billNo,
        purchaseAmountPaise: purchase.amountPaise,
        expiresOn,
      },
    });
    return row!.id;
  });
}

export async function findVouchersByCard(db: DbOrTx, rawCard: string) {
  const card = normaliseCode(rawCard);
  if (!card) return [];
  return db
    .select({
      voucher: vouchers,
      customerName: customers.name,
      customerMobile: customers.mobile,
      redeemedBillNo: sql<string | null>`(select p.bill_no from purchases p where p.id = ${ref(vouchers.redeemedPurchaseId)})`,
    })
    .from(vouchers)
    .innerJoin(customers, eq(customers.id, vouchers.customerId))
    .where(eq(vouchers.cardNo, card))
    .orderBy(desc(vouchers.issuedAt));
}

export async function redeemVoucher(
  db: Db,
  actor: Actor,
  /** `pricePaise`: the new phone's price before the reward. Vouchers issued with an amount don't need it. */
  input: { cardNo: string; purchaseId: number; pricePaise: number | null },
): Promise<number> {
  assertCan(actor, "issueRedeemVouchers");
  const cardNo = normaliseCardNo(input.cardNo);
  return db.transaction(async (tx) => {
    // The row lock makes a second, simultaneous redemption wait and then see "already used".
    const [voucher] = await tx
      .select()
      .from(vouchers)
      .where(and(eq(vouchers.cardNo, cardNo), ne(vouchers.status, "cancelled")))
      .for("update");
    if (!voucher) {
      const [cancelled] = await tx.select({ id: vouchers.id }).from(vouchers).where(eq(vouchers.cardNo, cardNo));
      throw new UserError(cancelled ? "This voucher was cancelled." : "No voucher has this card number.", "cardNo");
    }
    const [purchase] = await tx.select().from(purchases).where(eq(purchases.id, input.purchaseId)).for("share");
    if (!purchase) throw new UserError("Choose the bill the voucher is being used on.", "purchaseId");

    const rewards = await getSetting(tx, "rewards");
    const now = new Date();
    const problem = redeemProblem(
      {
        status: voucher.status,
        expiresOn: voucher.expiresOn,
        issuedOn: istDateOf(voucher.issuedAt),
        issuePurchaseId: voucher.issuePurchaseId,
        issueBillNo: voucher.issueBillNo,
      },
      {
        id: purchase.id,
        billNo: purchase.billNo,
        purchaseDate: purchase.purchaseDate,
        isPhone: purchase.isPhone,
        archived: Boolean(purchase.archivedAt),
      },
      istDateOf(now),
      rewards.redeemOn,
    );
    if (problem) throw new UserError(problem);
    const reward = redeemReward(voucher.amountPaise, input.pricePaise, await activeSlabs(tx));
    if (reward.problem !== undefined) throw new UserError(reward.problem, "price");
    const { rewardPaise } = reward;
    const pricePaise = voucher.amountPaise === null ? input.pricePaise : null;
    const priceProblem = pricePaise === null ? null : redeemPriceProblem(pricePaise, rewardPaise, purchase.amountPaise);
    if (priceProblem) throw new UserError(priceProblem, "price");

    await tx
      .update(vouchers)
      .set({ status: "redeemed", amountPaise: rewardPaise, redeemPricePaise: pricePaise, redeemedPurchaseId: purchase.id, redeemedAt: now, redeemedBy: actor.id })
      .where(eq(vouchers.id, voucher.id));
    await audit(tx, actor, {
      action: "voucher.redeemed",
      entity: "voucher",
      entityId: voucher.id,
      customerId: voucher.customerId,
      before: { status: voucher.status },
      after: {
        status: "redeemed",
        cardNo,
        amountPaise: rewardPaise,
        ...(pricePaise === null ? {} : { redeemPricePaise: pricePaise }),
        redeemedBillNo: purchase.billNo,
      },
    });
    return voucher.id;
  });
}

export async function cancelVoucher(db: Db, actor: Actor, voucherId: number, reason: string): Promise<void> {
  assertCan(actor, "cancelVouchers");
  const why = reason.replace(/\s+/g, " ").trim();
  if (!why) throw new UserError("Say why the voucher is being cancelled.", "reason");
  await db.transaction(async (tx) => {
    const [voucher] = await tx.select().from(vouchers).where(eq(vouchers.id, voucherId)).for("update");
    if (!voucher) throw new NotFoundError();
    if (voucher.status === "redeemed") throw new UserError("A voucher that has been used can't be cancelled.");
    if (voucher.status === "cancelled") throw new UserError("This voucher is already cancelled.");
    const now = new Date();
    await tx
      .update(vouchers)
      .set({ status: "cancelled", cancelledAt: now, cancelledBy: actor.id, cancelledReason: why })
      .where(eq(vouchers.id, voucherId));
    await audit(tx, actor, {
      action: "voucher.cancelled",
      entity: "voucher",
      entityId: voucherId,
      customerId: voucher.customerId,
      before: { status: voucher.status },
      after: { status: "cancelled", cardNo: voucher.cardNo, reason: why },
    });
  });
}

/** Nightly job: marks active vouchers past their last valid day as expired. */
export async function expireVouchers(db: Db, now = new Date()): Promise<number> {
  const today = istDateOf(now);
  return db.transaction(async (tx) => {
    const expired = await tx
      .update(vouchers)
      .set({ status: "expired", expiredAt: now })
      .where(and(eq(vouchers.status, "active"), lt(vouchers.expiresOn, today)))
      .returning({ id: vouchers.id, customerId: vouchers.customerId, cardNo: vouchers.cardNo, expiresOn: vouchers.expiresOn });
    await auditMany(
      tx,
      SYSTEM_ACTOR,
      expired.map((v) => ({
        action: "voucher.expired",
        entity: "voucher",
        entityId: v.id,
        customerId: v.customerId,
        before: { status: "active" },
        after: { status: "expired", cardNo: v.cardNo, expiresOn: v.expiresOn },
      })),
    );
    return expired.length;
  });
}

// ---------------------------------------------------------------------------
// Lists
// ---------------------------------------------------------------------------

export type VoucherView = "active" | "expiring" | "redeemed" | "expired" | "cancelled" | "all";

export type VoucherListFilters = { view: VoucherView; q?: string; redeemedThisMonth?: boolean; page?: number };

export const VOUCHERS_PER_PAGE = 50;
export const EXPIRING_SOON_DAYS = 30;

function voucherViewConditions(view: VoucherView, today: string): SQL[] {
  switch (view) {
    case "active":
      return [eq(vouchers.status, "active"), gte(vouchers.expiresOn, today)];
    case "expiring":
      return [eq(vouchers.status, "active"), gte(vouchers.expiresOn, today), lte(vouchers.expiresOn, addDays(today, EXPIRING_SOON_DAYS))];
    case "expired":
      // Includes active vouchers past their date that the nightly job hasn't marked yet.
      return [sql`(${vouchers.status} = 'expired' or (${vouchers.status} = 'active' and ${vouchers.expiresOn} < ${today}))`];
    case "redeemed":
      return [eq(vouchers.status, "redeemed")];
    case "cancelled":
      return [eq(vouchers.status, "cancelled")];
    case "all":
      return [];
  }
}

export async function listVouchers(db: DbOrTx, f: VoucherListFilters, monthStart?: Date, today = todayIST()) {
  const conds = voucherViewConditions(f.view, today);
  if (f.redeemedThisMonth && monthStart) conds.push(gte(vouchers.redeemedAt, monthStart));
  const q = f.q?.trim();
  if (q) {
    const card = normaliseCode(q);
    conds.push(sql`(${vouchers.cardNo} = ${card} or ${vouchers.issueBillNo} = ${card} or ${customers.name} ilike ${`%${q}%`})`);
  }
  const where = conds.length ? and(...conds) : undefined;
  const page = Math.max(1, f.page ?? 1);
  const order =
    f.view === "expiring" || f.view === "active"
      ? [asc(vouchers.expiresOn), asc(vouchers.id)]
      : f.view === "redeemed"
        ? [desc(vouchers.redeemedAt), desc(vouchers.id)]
        : [desc(vouchers.issuedAt), desc(vouchers.id)];
  const [rows, [total]] = await Promise.all([
    db
      .select({
        id: vouchers.id,
        cardNo: vouchers.cardNo,
        amountPaise: vouchers.amountPaise,
        status: vouchers.status,
        issuedAt: vouchers.issuedAt,
        expiresOn: vouchers.expiresOn,
        redeemedAt: vouchers.redeemedAt,
        issueBillNo: vouchers.issueBillNo,
        customerId: customers.id,
        customerName: customers.name,
        customerMobile: customers.mobile,
      })
      .from(vouchers)
      .innerJoin(customers, eq(customers.id, vouchers.customerId))
      .where(where)
      .orderBy(...order)
      .limit(VOUCHERS_PER_PAGE)
      .offset((page - 1) * VOUCHERS_PER_PAGE),
    db.select({ n: count() }).from(vouchers).innerJoin(customers, eq(customers.id, vouchers.customerId)).where(where),
  ]);
  return {
    rows: rows.map((r) => ({ ...r, status: effectiveVoucherStatus(r, today) as VoucherStatus })),
    total: total?.n ?? 0,
    page,
    pageSize: VOUCHERS_PER_PAGE,
  };
}

export async function voucherCounts(db: DbOrTx, monthStart: Date, today = todayIST()) {
  const [row] = await db
    .select({
      active: sql<number>`count(*) filter (where ${vouchers.status} = 'active' and ${vouchers.expiresOn} >= ${today})::int`,
      expiring: sql<number>`count(*) filter (where ${vouchers.status} = 'active' and ${vouchers.expiresOn} >= ${today} and ${vouchers.expiresOn} <= ${addDays(today, EXPIRING_SOON_DAYS)})::int`,
      redeemedThisMonth: sql<number>`count(*) filter (where ${vouchers.status} = 'redeemed' and ${vouchers.redeemedAt} >= ${monthStart})::int`,
    })
    .from(vouchers);
  return { active: row?.active ?? 0, expiring: row?.expiring ?? 0, redeemedThisMonth: row?.redeemedThisMonth ?? 0 };
}

export async function getVoucherDetail(db: DbOrTx, voucherId: number) {
  const [row] = await db
    .select({
      voucher: vouchers,
      customerName: customers.name,
      customerMobile: customers.mobile,
      issuedByName: sql<string | null>`(select u.name from users u where u.id = ${ref(vouchers.issuedBy)})`,
      redeemedByName: sql<string | null>`(select u.name from users u where u.id = ${ref(vouchers.redeemedBy)})`,
      cancelledByName: sql<string | null>`(select u.name from users u where u.id = ${ref(vouchers.cancelledBy)})`,
      issuePurchaseAmountPaise: sql<number>`(select p.amount_paise from purchases p where p.id = ${ref(vouchers.issuePurchaseId)})`,
      redeemedBillNo: sql<string | null>`(select p.bill_no from purchases p where p.id = ${ref(vouchers.redeemedPurchaseId)})`,
      redeemedBillAmountPaise: sql<number | null>`(select p.amount_paise from purchases p where p.id = ${ref(vouchers.redeemedPurchaseId)})`,
      redeemedCustomerId: sql<number | null>`(select p.customer_id from purchases p where p.id = ${ref(vouchers.redeemedPurchaseId)})`,
    })
    .from(vouchers)
    .innerJoin(customers, eq(customers.id, vouchers.customerId))
    .where(eq(vouchers.id, voucherId));
  return row ?? null;
}

