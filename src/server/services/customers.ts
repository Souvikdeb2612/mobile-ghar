/** Customers (SPEC §3.2): add, edit, archive, list with filters, and the customer page. */
import { and, asc, count, desc, eq, inArray, isNotNull, isNull, or, sql, type SQL } from "drizzle-orm";
import { can } from "@/lib/permissions";
import type { CustomerInput } from "@/lib/schemas";
import { assertCan, type Actor } from "../actor";
import { audit, diff, snapshot } from "../audit";
import type { Db, DbOrTx } from "../db";
import { ref } from "../db/sql";
import {
  auditLog,
  brands,
  customers,
  emiPlans,
  emiReminders,
  inboundEvents,
  lenders,
  messages,
  messageTemplates,
  purchases,
  users,
  vouchers,
} from "../db/schema";
import { NotFoundError, PermissionError, UserError } from "../errors";

export type Customer = typeof customers.$inferSelect;

const AUDITED_FIELDS = [
  "name",
  "mobile",
  "altMobile",
  "address",
  "dob",
  "language",
  "remindersOptIn",
  "remindersOptInSource",
  "offersOptIn",
  "offersOptInSource",
  "optedOutAt",
  "optOutReason",
  "notes",
] as const satisfies ReadonlyArray<keyof Customer>;

function auditView(c: Partial<Customer>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of AUDITED_FIELDS) if (key in c) out[key] = c[key];
  return snapshot(out);
}

export async function findCustomerByMobile(db: DbOrTx, mobile: string) {
  const [row] = await db
    .select({ id: customers.id, name: customers.name, archivedAt: customers.archivedAt })
    .from(customers)
    .where(eq(customers.mobile, mobile));
  return row ?? null;
}

const numberTaken = (name: string | null) =>
  name
    ? `This number already belongs to ${name}.`
    : "This number is already in the app from a Tally bill, without a name. Search for the number and add the name on that customer's page.";

/**
 * Gives a customer who came from a Tally bill without a name the one found
 * later. Never replaces a name: staff may have added it a moment ago.
 */
export async function fillCustomerName(
  tx: DbOrTx,
  actor: Actor,
  id: number,
  name: string,
  source: { tallySourceId: number } | { importId: number },
): Promise<boolean> {
  const [row] = await tx.update(customers).set({ name }).where(and(eq(customers.id, id), isNull(customers.name))).returning({ id: customers.id });
  if (!row) return false;
  await audit(tx, actor, {
    action: "customer.updated",
    entity: "customer",
    entityId: id,
    customerId: id,
    before: { name: null },
    after: { name, ...source },
  });
  return true;
}

/**
 * Consent fields to write, given the form input and the current record. On an
 * edit, a box the person didn't change leaves the stored value alone, so an
 * opt-out or opt-in that arrived after the form was opened survives the save.
 */
function consentChanges(existing: Customer | null, input: CustomerInput, actor: Actor, now: Date): Partial<Customer> {
  const out: Partial<Customer> = {};
  const toggledReminders =
    !existing || input.baselineRemindersOptIn === undefined || input.remindersOptIn !== (input.baselineRemindersOptIn === "1");
  const toggledOptIn = !existing || input.baselineOffersOptIn === undefined || input.offersOptIn !== (input.baselineOffersOptIn === "1");
  const toggledOptOut = !existing || input.baselineOptOut === undefined || input.optOut !== (input.baselineOptOut === "1");

  if (toggledReminders) {
    if (input.remindersOptIn && !existing?.remindersOptIn) {
      out.remindersOptIn = true;
      out.remindersOptInAt = now;
      out.remindersOptInSource = input.remindersOptInSource;
      out.remindersWithdrawnAt = null;
    } else if (!input.remindersOptIn && existing?.remindersOptIn) {
      out.remindersOptIn = false;
      out.remindersOptInAt = null;
      out.remindersOptInSource = null;
      out.remindersWithdrawnAt = now;
    }
  }
  if (
    input.remindersOptIn &&
    existing?.remindersOptIn &&
    input.remindersOptInSource &&
    input.remindersOptInSource !== existing.remindersOptInSource
  ) {
    out.remindersOptInSource = input.remindersOptInSource;
  }

  if (toggledOptIn) {
    if (input.offersOptIn && !existing?.offersOptIn) {
      out.offersOptIn = true;
      out.offersOptInAt = now;
      out.offersOptInSource = input.offersOptInSource;
      out.offersWithdrawnAt = null;
    } else if (!input.offersOptIn && existing?.offersOptIn) {
      out.offersOptIn = false;
      out.offersOptInAt = null;
      out.offersOptInSource = null;
      out.offersWithdrawnAt = now;
    }
  }
  if (input.offersOptIn && existing?.offersOptIn && input.offersOptInSource && input.offersOptInSource !== existing.offersOptInSource) {
    out.offersOptInSource = input.offersOptInSource;
  }

  if (toggledOptOut) {
    if (input.optOut && !existing?.optedOutAt) {
      out.optedOutAt = now;
      out.optOutReason = input.optOutReason ?? "Asked at the counter";
    } else if (!input.optOut && existing?.optedOutAt) {
      // Clearing an opt-out restarts messages to someone who said stop: admin only.
      if (!can(actor.role, "archive")) throw new PermissionError("Only the admin can clear an opt-out.");
      out.optedOutAt = null;
      out.optOutReason = null;
    }
  }
  if (input.optOut && existing?.optedOutAt && input.optOutReason && input.optOutReason !== existing.optOutReason) {
    out.optOutReason = input.optOutReason;
  }
  return out;
}

/**
 * Applies a STOP or YES that this number sent before it was a customer (or
 * before the number was moved to this customer). Opt-outs win over opt-ins.
 */
type ConsentFields = Partial<Pick<Customer, "optedOutAt" | "optOutReason" | "offersOptIn" | "offersOptInAt" | "offersOptInSource">>;

export async function withInboundConsent<T extends Partial<Customer>>(tx: DbOrTx, mobile: string, values: T): Promise<T & ConsentFields> {
  const events = await tx
    .select()
    .from(inboundEvents)
    .where(and(eq(inboundEvents.fromMobile, mobile), or(eq(inboundEvents.isOptOut, true), eq(inboundEvents.isOptIn, true))))
    .orderBy(desc(inboundEvents.receivedAt));
  const optOut = events.find((e) => e.isOptOut);
  const optIn = events.find((e) => e.isOptIn);
  const out: T & ConsentFields = { ...values };
  if (optOut && !out.optedOutAt) {
    out.optedOutAt = optOut.receivedAt;
    out.optOutReason = `Replied "${optOut.keyword}" on WhatsApp before being added`;
  } else if (optIn && !out.optedOutAt && !out.offersOptIn && !out.offersWithdrawnAt) {
    out.offersOptIn = true;
    out.offersOptInAt = optIn.receivedAt;
    out.offersOptInSource = `Replied "${optIn.keyword}" on WhatsApp`;
  }
  return out;
}

/** Links earlier WhatsApp replies from this number to the customer. */
export async function linkInboundEvents(tx: DbOrTx, customerId: number, mobile: string) {
  await tx
    .update(inboundEvents)
    .set({ customerId })
    .where(and(eq(inboundEvents.fromMobile, mobile), isNull(inboundEvents.customerId)));
}

/** Marks a customer's waiting messages as skipped (after an opt-out). */
export async function skipQueuedMessages(tx: DbOrTx, customerId: number, reason: string) {
  await tx
    .update(messages)
    .set({ status: "skipped", errorCode: reason, errorTitle: "Customer opted out" })
    .where(and(eq(messages.customerId, customerId), eq(messages.status, "queued")));
}

export async function createCustomer(db: DbOrTx, actor: Actor, input: CustomerInput): Promise<number> {
  assertCan(actor, "editRecords");
  return db.transaction(async (tx) => {
    const existing = await findCustomerByMobile(tx, input.mobile);
    if (existing) {
      throw new UserError(
        existing.archivedAt
          ? `This number belongs to ${existing.name ?? "a customer without a name"}, whose record is archived. Ask the admin to restore it.`
          : numberTaken(existing.name),
        "mobile",
      );
    }
    const now = new Date();
    const values = await withInboundConsent(tx, input.mobile, {
      name: input.name,
      mobile: input.mobile,
      altMobile: input.altMobile,
      address: input.address,
      dob: input.dob,
      language: input.language,
      notes: input.notes,
      createdBy: actor.id,
      ...consentChanges(null, input, actor, now),
    });
    const [row] = await tx.insert(customers).values(values).returning();
    await linkInboundEvents(tx, row!.id, row!.mobile);
    await audit(tx, actor, {
      action: "customer.created",
      entity: "customer",
      entityId: row!.id,
      customerId: row!.id,
      after: auditView(row!),
    });
    return row!.id;
  });
}

export async function updateCustomer(db: Db, actor: Actor, id: number, input: CustomerInput): Promise<void> {
  assertCan(actor, "editRecords");
  await db.transaction(async (tx) => {
    const [existing] = await tx.select().from(customers).where(eq(customers.id, id)).for("update");
    if (!existing) throw new NotFoundError();
    if (existing.archivedAt) throw new UserError("This customer is archived. Ask the admin to restore the record first.");
    if (input.mobile !== existing.mobile) {
      const other = await findCustomerByMobile(tx, input.mobile);
      if (other && other.id !== id) throw new UserError(numberTaken(other.name), "mobile");
    }
    const now = new Date();
    let next: Partial<Customer> = {
      name: input.name,
      mobile: input.mobile,
      altMobile: input.altMobile,
      address: input.address,
      dob: input.dob,
      language: input.language,
      notes: input.notes,
      ...consentChanges(existing, input, actor, now),
    };
    if (input.mobile !== existing.mobile) {
      const merged = await withInboundConsent(tx, input.mobile, { ...existing, ...next });
      next = { ...next, optedOutAt: merged.optedOutAt, optOutReason: merged.optOutReason, offersOptIn: merged.offersOptIn, offersOptInAt: merged.offersOptInAt, offersOptInSource: merged.offersOptInSource };
      await linkInboundEvents(tx, id, input.mobile);
    }
    const changes = diff(auditView(existing), auditView({ ...existing, ...next }));
    if (!changes) return;
    await tx.update(customers).set(next).where(eq(customers.id, id));
    if (next.optedOutAt && !existing.optedOutAt) await skipQueuedMessages(tx, id, "opted_out");
    await audit(tx, actor, { action: "customer.updated", entity: "customer", entityId: id, customerId: id, ...changes });
  });
}

export async function setCustomerArchived(db: Db, actor: Actor, id: number, archived: boolean): Promise<void> {
  assertCan(actor, "archive");
  await db.transaction(async (tx) => {
    const [existing] = await tx.select().from(customers).where(eq(customers.id, id)).for("update");
    if (!existing) throw new NotFoundError();
    if (Boolean(existing.archivedAt) === archived) return;
    const archivedAt = archived ? new Date() : null;
    await tx.update(customers).set({ archivedAt }).where(eq(customers.id, id));
    if (archived) {
      await tx
        .update(messages)
        .set({ status: "skipped", errorCode: "archived", errorTitle: "Customer archived" })
        .where(and(eq(messages.customerId, id), eq(messages.status, "queued")));
    }
    await audit(tx, actor, {
      action: archived ? "customer.archived" : "customer.restored",
      entity: "customer",
      entityId: id,
      customerId: id,
      before: { archivedAt: existing.archivedAt?.toISOString() ?? null },
      after: { archivedAt: archivedAt?.toISOString() ?? null },
    });
  });
}

export async function getCustomer(db: DbOrTx, id: number): Promise<Customer | null> {
  const [row] = await db.select().from(customers).where(eq(customers.id, id));
  return row ?? null;
}

// ---------------------------------------------------------------------------
// Customer page
// ---------------------------------------------------------------------------

export async function getCustomerDetail(db: DbOrTx, id: number, opts: { withActivity: boolean; withArchived: boolean }) {
  const customer = await getCustomer(db, id);
  if (!customer) return null;

  const purchaseRows = await db
    .select({
      purchase: purchases,
      brandName: brands.name,
      lenderName: lenders.name,
    })
    .from(purchases)
    .leftJoin(brands, eq(brands.id, purchases.brandId))
    .leftJoin(lenders, eq(lenders.id, purchases.lenderId))
    .where(and(eq(purchases.customerId, id), opts.withArchived ? undefined : isNull(purchases.archivedAt)))
    .orderBy(desc(purchases.purchaseDate), desc(purchases.id));

  const purchaseIds = purchaseRows.map((r) => r.purchase.id);
  const plans = purchaseIds.length
    ? await db
        .select({ plan: emiPlans, lenderName: lenders.name, paidUpdatedByName: users.name })
        .from(emiPlans)
        .innerJoin(lenders, eq(lenders.id, emiPlans.lenderId))
        .leftJoin(users, eq(users.id, emiPlans.paidUpdatedBy))
        .where(inArray(emiPlans.purchaseId, purchaseIds))
    : [];
  const planByPurchase = new Map(plans.map((p) => [p.plan.purchaseId, p]));

  const voucherRows = await db
    .select({
      voucher: vouchers,
      issueBillNo: vouchers.issueBillNo,
      redeemedBillNo: sql<string | null>`(select p.bill_no from purchases p where p.id = ${ref(vouchers.redeemedPurchaseId)})`,
    })
    .from(vouchers)
    .where(eq(vouchers.customerId, id))
    .orderBy(desc(vouchers.issuedAt));
  const voucherByPurchase = new Map(
    voucherRows.filter((v) => v.voucher.status !== "cancelled").map((v) => [v.voucher.issuePurchaseId, v.voucher]),
  );

  const messageRows = await db
    .select({
      id: messages.id,
      category: messages.category,
      status: messages.status,
      errorCode: messages.errorCode,
      errorTitle: messages.errorTitle,
      templateName: messageTemplates.metaName,
      language: messages.language,
      campaignId: messages.campaignId,
      sendMode: messages.sendMode,
      createdAt: messages.createdAt,
      sentAt: messages.sentAt,
      deliveredAt: messages.deliveredAt,
      readAt: messages.readAt,
    })
    .from(messages)
    .innerJoin(messageTemplates, eq(messageTemplates.id, messages.templateId))
    .where(eq(messages.customerId, id))
    .orderBy(desc(messages.createdAt))
    .limit(30);

  const activity = opts.withActivity
    ? await db
        .select({
          id: auditLog.id,
          action: auditLog.action,
          entity: auditLog.entity,
          entityId: auditLog.entityId,
          before: auditLog.before,
          after: auditLog.after,
          createdAt: auditLog.createdAt,
          actorName: users.name,
        })
        .from(auditLog)
        .leftJoin(users, eq(users.id, auditLog.actorId))
        .where(eq(auditLog.customerId, id))
        .orderBy(desc(auditLog.createdAt), desc(auditLog.id))
        .limit(15)
    : [];

  return {
    customer,
    purchases: purchaseRows.map((r) => ({
      ...r.purchase,
      brandName: r.brandName,
      lenderName: r.lenderName,
      plan: planByPurchase.get(r.purchase.id) ?? null,
      voucher: voucherByPurchase.get(r.purchase.id) ?? null,
    })),
    vouchers: voucherRows.map((v) => ({ ...v.voucher, redeemedBillNo: v.redeemedBillNo })),
    messages: messageRows,
    activity,
  };
}

export type CustomerDetail = NonNullable<Awaited<ReturnType<typeof getCustomerDetail>>>;

/** Last reminder per plan, for the "Send reminder" buttons. */
export async function lastRemindersForPlans(db: DbOrTx, planIds: number[]) {
  if (planIds.length === 0) return new Map<number, { createdAt: Date; status: string | null }>();
  const rows = await db
    .select({
      planId: emiReminders.emiPlanId,
      createdAt: emiReminders.createdAt,
      status: messages.status,
    })
    .from(emiReminders)
    .leftJoin(messages, eq(messages.id, emiReminders.messageId))
    .where(inArray(emiReminders.emiPlanId, planIds))
    .orderBy(desc(emiReminders.createdAt));
  const out = new Map<number, { createdAt: Date; status: string | null }>();
  for (const r of rows) if (!out.has(r.planId)) out.set(r.planId, { createdAt: r.createdAt, status: r.status });
  return out;
}

// ---------------------------------------------------------------------------
// Customer list
// ---------------------------------------------------------------------------

export type CustomerListFilters = {
  q?: string;
  brandId?: number;
  lenderId?: number;
  paymentType?: "cash" | "finance";
  purchasedFrom?: string;
  purchasedTo?: string;
  dueFrom?: string;
  dueTo?: string;
  archived?: boolean;
  /** Only customers from Tally bills that had no buyer name. */
  nameMissing?: boolean;
  page?: number;
};

export const CUSTOMERS_PER_PAGE = 50;

export async function listCustomers(db: DbOrTx, f: CustomerListFilters) {
  const conds: SQL[] = [f.archived ? isNotNull(customers.archivedAt) : isNull(customers.archivedAt)];
  if (f.nameMissing) conds.push(isNull(customers.name));

  const q = f.q?.trim();
  if (q) {
    const digits = q.replace(/\D/g, "");
    const byName = sql`${customers.name} ilike ${`%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`}`;
    conds.push(digits.length >= 4 ? or(byName, sql`${customers.mobile} like ${`%${digits}%`}`)! : byName);
  }

  const purchaseConds: SQL[] = [];
  if (f.brandId) purchaseConds.push(sql`p.brand_id = ${f.brandId}`);
  if (f.lenderId) purchaseConds.push(sql`p.lender_id = ${f.lenderId}`);
  if (f.paymentType) purchaseConds.push(sql`p.payment_type = ${f.paymentType}`);
  if (f.purchasedFrom) purchaseConds.push(sql`p.purchase_date >= ${f.purchasedFrom}`);
  if (f.purchasedTo) purchaseConds.push(sql`p.purchase_date <= ${f.purchasedTo}`);
  if (purchaseConds.length) {
    conds.push(
      sql`exists (select 1 from purchases p where p.customer_id = ${ref(customers.id)} and p.archived_at is null and ${sql.join(purchaseConds, sql` and `)})`,
    );
  }
  if (f.dueFrom || f.dueTo) {
    const dueConds: SQL[] = [];
    if (f.dueFrom) dueConds.push(sql`e.next_due_date >= ${f.dueFrom}`);
    if (f.dueTo) dueConds.push(sql`e.next_due_date <= ${f.dueTo}`);
    conds.push(
      sql`exists (select 1 from emi_plans e join purchases p on p.id = e.purchase_id where p.customer_id = ${ref(customers.id)} and e.status = 'active' and e.archived_at is null and p.archived_at is null and ${sql.join(dueConds, sql` and `)})`,
    );
  }

  const where = and(...conds);
  const page = Math.max(1, f.page ?? 1);
  const [rows, [total]] = await Promise.all([
    db
      .select({
        id: customers.id,
        name: customers.name,
        mobile: customers.mobile,
        optedOutAt: customers.optedOutAt,
        archivedAt: customers.archivedAt,
        latestPhone: sql<string | null>`(select concat_ws(' ', b.name, p.model) from purchases p left join brands b on b.id = p.brand_id where p.customer_id = ${ref(customers.id)} and p.archived_at is null order by p.purchase_date desc, p.id desc limit 1)`,
        latestPurchaseDate: sql<string | null>`(select p.purchase_date::text from purchases p where p.customer_id = ${ref(customers.id)} and p.archived_at is null order by p.purchase_date desc, p.id desc limit 1)`,
        nextDueDate: sql<string | null>`(select min(e.next_due_date)::text from emi_plans e join purchases p on p.id = e.purchase_id where p.customer_id = ${ref(customers.id)} and e.status = 'active' and e.archived_at is null and p.archived_at is null)`,
        purchaseCount: sql<number>`(select count(*)::int from purchases p where p.customer_id = ${ref(customers.id)} and p.archived_at is null)`,
      })
      .from(customers)
      .where(where)
      .orderBy(desc(customers.createdAt), desc(customers.id))
      .limit(CUSTOMERS_PER_PAGE)
      .offset((page - 1) * CUSTOMERS_PER_PAGE),
    db.select({ n: count() }).from(customers).where(where),
  ]);
  return { rows, total: total?.n ?? 0, page, pageSize: CUSTOMERS_PER_PAGE };
}

/** Purchases of this customer that can still earn a voucher (for the "Issue voucher" page). */
export async function customerPurchasesForPicker(db: DbOrTx, customerId: number) {
  return db
    .select({
      id: purchases.id,
      billNo: purchases.billNo,
      purchaseDate: purchases.purchaseDate,
      model: purchases.model,
      brandName: brands.name,
      amountPaise: purchases.amountPaise,
    })
    .from(purchases)
    .leftJoin(brands, eq(brands.id, purchases.brandId))
    .where(and(eq(purchases.customerId, customerId), isNull(purchases.archivedAt)))
    .orderBy(desc(purchases.purchaseDate), asc(purchases.id));
}
