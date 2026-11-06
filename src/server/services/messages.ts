/** Message log and spend (SPEC §3.1, §3.4). */
import { and, count, desc, eq, sql, type SQL } from "drizzle-orm";
import { startOfMonthIST, startOfNextMonthIST } from "@/lib/dates";
import type { DbOrTx } from "../db";
import { campaigns, customers, messages, messageTemplates } from "../db/schema";

/** When a sent or finished message counts for a month. */
const monthTime = sql`coalesce(${messages.sentAt}, ${messages.failedAt}, ${messages.createdAt})`;

/**
 * Messages that belong to the current month: everything still waiting to
 * send (it will be billed now or later, never in a past month), plus what was
 * sent or finished this month. Only meaningful for the current month.
 */
function currentMonth(from: Date, to: Date) {
  return sql`(${messages.status} = 'queued' or (${monthTime} >= ${from} and ${monthTime} < ${to}))`;
}

/**
 * Spend counts queued, sent, delivered and read messages at their estimated
 * cost. Failed and skipped messages aren't charged (docs/whatsapp.md).
 */
const charged = sql`${messages.status} in ('queued', 'sent', 'delivered', 'read')`;

export type CategoryStats = { sent: number; delivered: number; failed: number; queued: number; skipped: number; spendPaise: number };

export async function monthMessageStats(db: DbOrTx, now = new Date()) {
  const from = startOfMonthIST(now);
  const to = startOfNextMonthIST(now);
  const rows = await db
    .select({
      category: messages.category,
      sent: sql<number>`count(*) filter (where ${messages.status} in ('sent','delivered','read'))::int`,
      delivered: sql<number>`count(*) filter (where ${messages.status} in ('delivered','read'))::int`,
      failed: sql<number>`count(*) filter (where ${messages.status} = 'failed')::int`,
      queued: sql<number>`count(*) filter (where ${messages.status} = 'queued')::int`,
      skipped: sql<number>`count(*) filter (where ${messages.status} = 'skipped')::int`,
      spendPaise: sql<number>`coalesce(sum(${messages.estCostPaise}) filter (where ${charged}), 0)::int`,
    })
    .from(messages)
    .where(currentMonth(from, to))
    .groupBy(messages.category);
  const empty: CategoryStats = { sent: 0, delivered: 0, failed: 0, queued: 0, skipped: 0, spendPaise: 0 };
  const reminders = rows.find((r) => r.category === "utility") ?? empty;
  const offers = rows.find((r) => r.category === "marketing") ?? empty;
  return { reminders, offers, totalSpendPaise: reminders.spendPaise + offers.spendPaise, from, to };
}

export async function offerSpendThisMonth(db: DbOrTx, now = new Date()): Promise<number> {
  return (await monthMessageStats(db, now)).offers.spendPaise;
}

export type MessageFilters = {
  category?: "utility" | "marketing";
  status?: "queued" | "sent" | "delivered" | "read" | "failed" | "skipped";
  thisMonth?: boolean;
  campaignId?: number;
  page?: number;
};

export const MESSAGES_PER_PAGE = 50;

export async function listMessages(db: DbOrTx, f: MessageFilters, now = new Date()) {
  const conds: SQL[] = [];
  if (f.category) conds.push(eq(messages.category, f.category));
  if (f.status === "sent") conds.push(sql`${messages.status} in ('sent','delivered','read')`);
  else if (f.status) conds.push(eq(messages.status, f.status));
  if (f.campaignId) conds.push(eq(messages.campaignId, f.campaignId));
  if (f.thisMonth) conds.push(currentMonth(startOfMonthIST(now), startOfNextMonthIST(now)));
  const where = conds.length ? and(...conds) : undefined;
  const page = Math.max(1, f.page ?? 1);
  const [rows, [total]] = await Promise.all([
    db
      .select({
        id: messages.id,
        category: messages.category,
        status: messages.status,
        errorCode: messages.errorCode,
        errorTitle: messages.errorTitle,
        toMobile: messages.toMobile,
        language: messages.language,
        sendMode: messages.sendMode,
        estCostPaise: messages.estCostPaise,
        createdAt: messages.createdAt,
        sentAt: messages.sentAt,
        deliveredAt: messages.deliveredAt,
        readAt: messages.readAt,
        customerId: customers.id,
        customerName: customers.name,
        templateName: messageTemplates.metaName,
        campaignId: campaigns.id,
        campaignName: campaigns.name,
      })
      .from(messages)
      .innerJoin(customers, eq(customers.id, messages.customerId))
      .innerJoin(messageTemplates, eq(messageTemplates.id, messages.templateId))
      .leftJoin(campaigns, eq(campaigns.id, messages.campaignId))
      .where(where)
      .orderBy(desc(messages.createdAt), desc(messages.id))
      .limit(MESSAGES_PER_PAGE)
      .offset((page - 1) * MESSAGES_PER_PAGE),
    db.select({ n: count() }).from(messages).where(where),
  ]);
  return { rows, total: total?.n ?? 0, page, pageSize: MESSAGES_PER_PAGE };
}

export async function queuedCount(db: DbOrTx): Promise<number> {
  const [row] = await db.select({ n: count() }).from(messages).where(eq(messages.status, "queued"));
  return row?.n ?? 0;
}
