/** The activity log (SPEC §3.6, admin only): filters by date, user, customer and event type. */
import { and, count, desc, eq, gte, inArray, isNull, lt, sql, type SQL } from "drizzle-orm";
import { addDays, istToUtc, type PlainDate } from "@/lib/dates";
import type { DbOrTx } from "../db";
import { auditLog, customers, messages, users } from "../db/schema";

export const EVENT_TYPES = {
  customer: "Customers",
  purchase: "Purchases",
  emi_plan: "EMI plans",
  reminder: "Manual reminders",
  message: "Messages",
  campaign: "Offers",
  voucher: "Vouchers",
  user: "Users",
  settings: "Settings",
  template: "Templates",
  lender: "Lenders",
  brand: "Brands",
  import: "Imports",
} as const;

export type EventType = keyof typeof EVENT_TYPES;

export type ActivityFilters = {
  from?: PlainDate;
  to?: PlainDate;
  actorId?: string;
  customerId?: number;
  type?: EventType;
  page?: number;
};

export const ACTIVITY_PER_PAGE = 50;

export async function listActivity(db: DbOrTx, f: ActivityFilters) {
  const conds: SQL[] = [];
  if (f.from) conds.push(gte(auditLog.createdAt, istToUtc(f.from)));
  if (f.to) conds.push(lt(auditLog.createdAt, istToUtc(addDays(f.to, 1))));
  if (f.actorId === "system") conds.push(isNull(auditLog.actorId));
  else if (f.actorId) conds.push(eq(auditLog.actorId, f.actorId));
  if (f.customerId) conds.push(eq(auditLog.customerId, f.customerId));
  if (f.type) conds.push(sql`${auditLog.action} like ${`${f.type}.%`}`);
  const where = conds.length ? and(...conds) : undefined;
  const page = Math.max(1, f.page ?? 1);
  const [rows, [total]] = await Promise.all([
    db
      .select({
        id: auditLog.id,
        action: auditLog.action,
        entity: auditLog.entity,
        entityId: auditLog.entityId,
        before: auditLog.before,
        after: auditLog.after,
        createdAt: auditLog.createdAt,
        actorName: users.name,
        customerId: auditLog.customerId,
        customerName: customers.name,
      })
      .from(auditLog)
      .leftJoin(users, eq(users.id, auditLog.actorId))
      .leftJoin(customers, eq(customers.id, auditLog.customerId))
      .where(where)
      .orderBy(desc(auditLog.createdAt), desc(auditLog.id))
      .limit(ACTIVITY_PER_PAGE)
      .offset((page - 1) * ACTIVITY_PER_PAGE),
    db.select({ n: count() }).from(auditLog).where(where),
  ]);

  // Show each message's latest delivery status next to its "sent" entry.
  const messageIds = rows.filter((r) => r.entity === "message").map((r) => Number(r.entityId));
  const statuses = messageIds.length
    ? await db.select({ id: messages.id, status: messages.status }).from(messages).where(inArray(messages.id, messageIds))
    : [];
  const statusById = new Map(statuses.map((s) => [String(s.id), s.status]));
  return {
    rows: rows.map((r) => ({ ...r, currentStatus: r.entity === "message" ? (statusById.get(r.entityId) ?? null) : null })),
    total: total?.n ?? 0,
    page,
    pageSize: ACTIVITY_PER_PAGE,
  };
}
