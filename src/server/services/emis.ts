/** EMI plans (SPEC §3.3): paid amount, next due date, balance, closing, lists. */
import { and, asc, count, desc, eq, gte, isNull, lte, lt, sql, type SQL } from "drizzle-orm";
import { addDays, todayIST, type PlainDate } from "@/lib/dates";
import { advancePaidPaise, carriedPaidPaise, derivePlanState, emiTermsProblems, nextInstalmentNo, type EmiTerms } from "@/lib/emi";
import { assertCan, type Actor } from "../actor";
import { audit, diff, snapshot } from "../audit";
import type { Db, DbOrTx } from "../db";
import { ref } from "../db/sql";
import { brands, customers, emiPlans, emiReminders, lenders, messages, purchases, users } from "../db/schema";
import { NotFoundError, UserError } from "../errors";

export type EmiPlan = typeof emiPlans.$inferSelect;

export const AUTO_CLOSE_REASON = "Fully paid";

export type PlanTermsInput = {
  lenderId: number;
  agreementNo: string | null;
  downPaymentPaise: number | null;
  emiAmountPaise: number;
  tenureMonths: number;
  advanceEmis: number;
  firstDueDate: PlainDate;
  paidAmountPaise: number;
};

/**
 * Status fields after terms or the paid amount change. Fully paid plans close
 * automatically; a plan that was closed only because it was fully paid
 * reopens if a correction leaves a balance. Plans the admin closed stay closed.
 */
export function statusAfterChange(
  current: Pick<EmiPlan, "status" | "closeReason" | "closedAt" | "closedBy"> | null,
  terms: EmiTerms,
  actor: Actor,
  now: Date,
): Pick<EmiPlan, "status" | "closedAt" | "closedBy" | "closeReason" | "nextDueDate"> {
  const { nextDueDate, fullyPaid } = derivePlanState(terms);
  if (fullyPaid) {
    if (current?.status === "closed") {
      return { status: "closed", closedAt: current.closedAt, closedBy: current.closedBy, closeReason: current.closeReason, nextDueDate };
    }
    return { status: "closed", closedAt: now, closedBy: actor.id, closeReason: AUTO_CLOSE_REASON, nextDueDate };
  }
  if (current?.status === "closed" && current.closeReason !== AUTO_CLOSE_REASON) {
    return { status: "closed", closedAt: current.closedAt, closedBy: current.closedBy, closeReason: current.closeReason, nextDueDate };
  }
  return { status: "active", closedAt: null, closedBy: null, closeReason: null, nextDueDate };
}

const PLAN_AUDIT_FIELDS = [
  "lenderId",
  "agreementNo",
  "downPaymentPaise",
  "emiAmountPaise",
  "tenureMonths",
  "advanceEmis",
  "firstDueDate",
  "paidAmountPaise",
  "nextDueDate",
  "status",
  "closeReason",
] as const;

export function planAuditView(p: Partial<EmiPlan>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of PLAN_AUDIT_FIELDS) if (k in p) out[k] = p[k];
  return snapshot(out);
}

async function customerIdForPlan(tx: DbOrTx, planId: number): Promise<number | null> {
  const [row] = await tx
    .select({ customerId: purchases.customerId })
    .from(emiPlans)
    .innerJoin(purchases, eq(purchases.id, emiPlans.purchaseId))
    .where(eq(emiPlans.id, planId));
  return row?.customerId ?? null;
}

/** Creates the plan for a finance purchase (inside the purchase's transaction). */
export async function insertPlan(
  tx: DbOrTx,
  actor: Actor,
  purchaseId: number,
  customerId: number,
  terms: PlanTermsInput,
  now = new Date(),
): Promise<number> {
  const problems = emiTermsProblems(terms);
  if (problems.length) throw new UserError(problems[0]!);
  const values = {
    purchaseId,
    ...terms,
    paidUpdatedAt: now,
    paidUpdatedBy: actor.id,
    ...statusAfterChange(null, terms, actor, now),
  };
  const [row] = await tx.insert(emiPlans).values(values).returning();
  await audit(tx, actor, {
    action: "emi_plan.created",
    entity: "emi_plan",
    entityId: row!.id,
    customerId,
    after: planAuditView(row!),
  });
  return row!.id;
}

/** Updates a plan's terms (from the purchase form or an import). */
export async function updatePlanTerms(
  tx: DbOrTx,
  actor: Actor,
  planId: number,
  terms: PlanTermsInput,
  opts: { action?: string; now?: Date; keepPaid?: boolean } = {},
): Promise<boolean> {
  const now = opts.now ?? new Date();
  const [plan] = await tx.select().from(emiPlans).where(eq(emiPlans.id, planId)).for("update");
  if (!plan) throw new NotFoundError();
  // Keeping the paid amount: the advance EMIs are worked out for the new terms, and what was paid beyond them is kept.
  if (opts.keepPaid) terms = { ...terms, paidAmountPaise: carriedPaidPaise(plan, terms) };
  const problems = emiTermsProblems(terms);
  if (problems.length) throw new UserError(problems[0]!);
  const next = { ...terms, ...statusAfterChange(plan, terms, actor, now) };
  const changes = diff(planAuditView(plan), planAuditView({ ...plan, ...next }));
  if (!changes) return false;
  const paidChanged = plan.paidAmountPaise !== terms.paidAmountPaise;
  await tx
    .update(emiPlans)
    .set({ ...next, ...(paidChanged ? { paidUpdatedAt: now, paidUpdatedBy: actor.id } : {}) })
    .where(eq(emiPlans.id, planId));
  await audit(tx, actor, {
    action: opts.action ?? "emi_plan.updated",
    entity: "emi_plan",
    entityId: planId,
    customerId: await customerIdForPlan(tx, planId),
    ...changes,
  });
  return true;
}

export async function updatePaidAmount(db: Db, actor: Actor, planId: number, paidPaise: number): Promise<void> {
  assertCan(actor, "editRecords");
  await db.transaction(async (tx) => {
    const [plan] = await tx.select().from(emiPlans).where(eq(emiPlans.id, planId)).for("update");
    if (!plan) throw new NotFoundError();
    if (plan.archivedAt) throw new UserError("This plan is archived.");
    const total = plan.emiAmountPaise * plan.tenureMonths;
    if (paidPaise < 0) throw new UserError("Amount paid can't be negative.", "paidAmount");
    if (paidPaise > total) throw new UserError("Amount paid can't be more than EMI amount × number of EMIs.", "paidAmount");
    if (paidPaise < advancePaidPaise(plan)) {
      throw new UserError(`Amount paid must include the ${plan.advanceEmis === 1 ? "EMI" : `${plan.advanceEmis} EMIs`} paid in advance at the purchase.`, "paidAmount");
    }
    const now = new Date();
    const terms = { ...plan, paidAmountPaise: paidPaise };
    const next = { paidAmountPaise: paidPaise, ...statusAfterChange(plan, terms, actor, now) };
    // Recording the same amount again still confirms it is up to date.
    await tx
      .update(emiPlans)
      .set({ ...next, paidUpdatedAt: now, paidUpdatedBy: actor.id })
      .where(eq(emiPlans.id, planId));
    const changes = diff(planAuditView(plan), planAuditView({ ...plan, ...next })) ?? {
      before: { paidAmountPaise: plan.paidAmountPaise },
      after: { paidAmountPaise: paidPaise },
    };
    await audit(tx, actor, {
      action: "emi_plan.paid_updated",
      entity: "emi_plan",
      entityId: planId,
      customerId: await customerIdForPlan(tx, planId),
      ...changes,
    });
  });
}

export async function closePlan(db: Db, actor: Actor, planId: number, reason: string): Promise<void> {
  assertCan(actor, "archive");
  const why = reason.trim();
  if (!why) throw new UserError("Say why the plan is being closed.", "reason");
  await db.transaction(async (tx) => {
    const [plan] = await tx.select().from(emiPlans).where(eq(emiPlans.id, planId)).for("update");
    if (!plan) throw new NotFoundError();
    if (plan.status === "closed") throw new UserError("This plan is already closed.");
    const now = new Date();
    await tx
      .update(emiPlans)
      .set({ status: "closed", closedAt: now, closedBy: actor.id, closeReason: why })
      .where(eq(emiPlans.id, planId));
    await audit(tx, actor, {
      action: "emi_plan.closed",
      entity: "emi_plan",
      entityId: planId,
      customerId: await customerIdForPlan(tx, planId),
      before: { status: plan.status },
      after: { status: "closed", closeReason: why },
    });
  });
}

export async function reopenPlan(db: Db, actor: Actor, planId: number): Promise<void> {
  assertCan(actor, "archive");
  await db.transaction(async (tx) => {
    const [plan] = await tx.select().from(emiPlans).where(eq(emiPlans.id, planId)).for("update");
    if (!plan) throw new NotFoundError();
    if (plan.status !== "closed") return;
    if (derivePlanState(plan).fullyPaid) throw new UserError("This plan is fully paid, so it stays closed.");
    await tx
      .update(emiPlans)
      .set({ status: "active", closedAt: null, closedBy: null, closeReason: null, nextDueDate: derivePlanState(plan).nextDueDate })
      .where(eq(emiPlans.id, planId));
    await audit(tx, actor, {
      action: "emi_plan.reopened",
      entity: "emi_plan",
      entityId: planId,
      customerId: await customerIdForPlan(tx, planId),
      before: { status: "closed", closeReason: plan.closeReason },
      after: { status: "active" },
    });
  });
}

export async function setPlanArchived(db: Db, actor: Actor, planId: number, archived: boolean): Promise<void> {
  assertCan(actor, "archive");
  await db.transaction(async (tx) => {
    const [plan] = await tx.select().from(emiPlans).where(eq(emiPlans.id, planId)).for("update");
    if (!plan) throw new NotFoundError();
    if (Boolean(plan.archivedAt) === archived) return;
    const archivedAt = archived ? new Date() : null;
    await tx.update(emiPlans).set({ archivedAt }).where(eq(emiPlans.id, planId));
    if (archived) {
      await tx
        .update(messages)
        .set({ status: "skipped", errorCode: "plan_archived", errorTitle: "EMI plan archived" })
        .where(and(eq(messages.emiPlanId, planId), eq(messages.status, "queued")));
    }
    await audit(tx, actor, {
      action: archived ? "emi_plan.archived" : "emi_plan.restored",
      entity: "emi_plan",
      entityId: planId,
      customerId: await customerIdForPlan(tx, planId),
      before: { archivedAt: plan.archivedAt?.toISOString() ?? null },
      after: { archivedAt: archivedAt?.toISOString() ?? null },
    });
  });
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

export async function getPlanDetail(db: DbOrTx, planId: number) {
  const [row] = await db
    .select({
      plan: emiPlans,
      lenderName: lenders.name,
      paidUpdatedByName: users.name,
      purchase: purchases,
      brandName: brands.name,
      customer: {
        id: customers.id,
        name: customers.name,
        mobile: customers.mobile,
        language: customers.language,
        optedOutAt: customers.optedOutAt,
        remindersOptIn: customers.remindersOptIn,
        remindersWithdrawnAt: customers.remindersWithdrawnAt,
        archivedAt: customers.archivedAt,
      },
    })
    .from(emiPlans)
    .innerJoin(lenders, eq(lenders.id, emiPlans.lenderId))
    .innerJoin(purchases, eq(purchases.id, emiPlans.purchaseId))
    .innerJoin(customers, eq(customers.id, purchases.customerId))
    .leftJoin(brands, eq(brands.id, purchases.brandId))
    .leftJoin(users, eq(users.id, emiPlans.paidUpdatedBy))
    .where(eq(emiPlans.id, planId));
  if (!row) return null;

  const reminders = await db
    .select({
      id: emiReminders.id,
      instalmentNo: emiReminders.instalmentNo,
      dueDate: emiReminders.dueDate,
      kind: emiReminders.kind,
      createdAt: emiReminders.createdAt,
      status: messages.status,
      errorCode: messages.errorCode,
      errorTitle: messages.errorTitle,
      sendMode: messages.sendMode,
      createdByName: users.name,
    })
    .from(emiReminders)
    .leftJoin(messages, eq(messages.id, emiReminders.messageId))
    .leftJoin(users, eq(users.id, emiReminders.createdBy))
    .where(eq(emiReminders.emiPlanId, planId))
    .orderBy(desc(emiReminders.createdAt))
    .limit(50);

  return { ...row, reminders, nextInstalment: nextInstalmentNo(row.plan) };
}

/** "consent": active plans whose customer hasn't agreed to EMI reminders (and didn't withdraw), so none are sent. */
export type EmiView = "week" | "overdue" | "active" | "closed" | "consent";

export type EmiListFilters = {
  view: EmiView;
  lenderId?: number;
  dueFrom?: string;
  dueTo?: string;
  q?: string;
  page?: number;
};

export const EMIS_PER_PAGE = 50;

function viewConditions(view: EmiView, today: PlainDate): SQL[] {
  const live = [isNull(emiPlans.archivedAt), isNull(purchases.archivedAt), isNull(customers.archivedAt)];
  switch (view) {
    case "week":
      return [...live, eq(emiPlans.status, "active"), gte(emiPlans.nextDueDate, today), lte(emiPlans.nextDueDate, addDays(today, 6))];
    case "overdue":
      return [...live, eq(emiPlans.status, "active"), lt(emiPlans.nextDueDate, today)];
    case "active":
      return [...live, eq(emiPlans.status, "active")];
    case "closed":
      return [...live, eq(emiPlans.status, "closed")];
    case "consent":
      return [
        ...live,
        eq(emiPlans.status, "active"),
        isNull(customers.optedOutAt),
        eq(customers.remindersOptIn, false),
        isNull(customers.remindersWithdrawnAt),
      ];
  }
}

export async function listEmiPlans(db: DbOrTx, f: EmiListFilters, today = todayIST()) {
  const conds = viewConditions(f.view, today);
  if (f.lenderId) conds.push(eq(emiPlans.lenderId, f.lenderId));
  if (f.dueFrom) conds.push(gte(emiPlans.nextDueDate, f.dueFrom));
  if (f.dueTo) conds.push(lte(emiPlans.nextDueDate, f.dueTo));
  const q = f.q?.trim();
  if (q) {
    const digits = q.replace(/\D/g, "");
    conds.push(
      digits.length >= 4
        ? sql`(${customers.name} ilike ${`%${q}%`} or ${customers.mobile} like ${`%${digits}%`} or ${emiPlans.agreementNo} ilike ${`%${q}%`})`
        : sql`(${customers.name} ilike ${`%${q}%`} or ${emiPlans.agreementNo} ilike ${`%${q}%`})`,
    );
  }
  const where = and(...conds);
  const page = Math.max(1, f.page ?? 1);
  const base = db
    .select({
      planId: emiPlans.id,
      nextDueDate: emiPlans.nextDueDate,
      emiAmountPaise: emiPlans.emiAmountPaise,
      tenureMonths: emiPlans.tenureMonths,
      advanceEmis: emiPlans.advanceEmis,
      paidAmountPaise: emiPlans.paidAmountPaise,
      firstDueDate: emiPlans.firstDueDate,
      paidUpdatedAt: emiPlans.paidUpdatedAt,
      status: emiPlans.status,
      lenderName: lenders.name,
      customerId: customers.id,
      customerName: customers.name,
      mobile: customers.mobile,
      optedOutAt: customers.optedOutAt,
      remindersOptIn: customers.remindersOptIn,
      model: purchases.model,
      brandName: brands.name,
      lastReminderAt: sql<string | null>`(select max(r.created_at)::text from emi_reminders r where r.emi_plan_id = ${ref(emiPlans.id)})`,
    })
    .from(emiPlans)
    .innerJoin(purchases, eq(purchases.id, emiPlans.purchaseId))
    .innerJoin(customers, eq(customers.id, purchases.customerId))
    .innerJoin(lenders, eq(lenders.id, emiPlans.lenderId))
    .leftJoin(brands, eq(brands.id, purchases.brandId))
    .where(where);
  const [rows, [total]] = await Promise.all([
    base
      .orderBy(f.view === "closed" ? desc(emiPlans.closedAt) : asc(emiPlans.nextDueDate), asc(emiPlans.id))
      .limit(EMIS_PER_PAGE)
      .offset((page - 1) * EMIS_PER_PAGE),
    db
      .select({ n: count() })
      .from(emiPlans)
      .innerJoin(purchases, eq(purchases.id, emiPlans.purchaseId))
      .innerJoin(customers, eq(customers.id, purchases.customerId))
      .where(where),
  ]);
  return { rows, total: total?.n ?? 0, page, pageSize: EMIS_PER_PAGE };
}

/**
 * Finance purchases with no EMI plan yet, newest first: sales imported from a
 * Tally register, which has no EMI details, until someone adds them.
 */
export async function listFinanceWithoutPlan(db: DbOrTx, f: { lenderId?: number; q?: string; page?: number }) {
  const conds: SQL[] = [
    eq(purchases.paymentType, "finance"),
    isNull(purchases.archivedAt),
    isNull(customers.archivedAt),
    sql`not exists (select 1 from ${emiPlans} where ${emiPlans.purchaseId} = ${purchases.id})`,
  ];
  if (f.lenderId) conds.push(eq(purchases.lenderId, f.lenderId));
  const q = f.q?.trim();
  if (q) {
    const digits = q.replace(/\D/g, "");
    conds.push(
      digits.length >= 4
        ? sql`(${customers.name} ilike ${`%${q}%`} or ${customers.mobile} like ${`%${digits}%`} or ${purchases.billNo} ilike ${`%${q}%`})`
        : sql`(${customers.name} ilike ${`%${q}%`} or ${purchases.billNo} ilike ${`%${q}%`})`,
    );
  }
  const where = and(...conds);
  const page = Math.max(1, f.page ?? 1);
  const [rows, [total]] = await Promise.all([
    db
      .select({
        purchaseId: purchases.id,
        billNo: purchases.billNo,
        purchaseDate: purchases.purchaseDate,
        amountPaise: purchases.amountPaise,
        model: purchases.model,
        brandName: brands.name,
        lenderName: lenders.name,
        customerId: customers.id,
        customerName: customers.name,
        mobile: customers.mobile,
      })
      .from(purchases)
      .innerJoin(customers, eq(customers.id, purchases.customerId))
      .leftJoin(lenders, eq(lenders.id, purchases.lenderId))
      .leftJoin(brands, eq(brands.id, purchases.brandId))
      .where(where)
      .orderBy(desc(purchases.purchaseDate), desc(purchases.id))
      .limit(EMIS_PER_PAGE)
      .offset((page - 1) * EMIS_PER_PAGE),
    db.select({ n: count() }).from(purchases).innerJoin(customers, eq(customers.id, purchases.customerId)).where(where),
  ]);
  return { rows, total: total?.n ?? 0, page, pageSize: EMIS_PER_PAGE };
}

export function upcomingEmiPreview(db: DbOrTx, today: PlainDate) {
  return db
    .select({
      id: emiPlans.id,
      dueDate: emiPlans.nextDueDate,
      amountPaise: emiPlans.emiAmountPaise,
      customer: customers.name,
      lender: lenders.name,
    })
    .from(emiPlans)
    .innerJoin(purchases, eq(purchases.id, emiPlans.purchaseId))
    .innerJoin(customers, eq(customers.id, purchases.customerId))
    .innerJoin(lenders, eq(lenders.id, emiPlans.lenderId))
    .where(and(...viewConditions("week", today)))
    .orderBy(asc(emiPlans.nextDueDate), asc(emiPlans.id))
    .limit(4);
}

export async function countEmisDueThisWeek(db: DbOrTx, today = todayIST()): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(emiPlans)
    .innerJoin(purchases, eq(purchases.id, emiPlans.purchaseId))
    .innerJoin(customers, eq(customers.id, purchases.customerId))
    .where(and(...viewConditions("week", today)));
  return row?.n ?? 0;
}
