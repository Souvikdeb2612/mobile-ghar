/** Bills waiting under Imports → Tally sync → Bills to review, by reason and month (hundreds can be held at once). */
import { and, asc, count, desc, eq, gte, sql } from "drizzle-orm";
import type { DbOrTx } from "../db";
import { tallyReceipts } from "../db/schema";

export const REVIEW_PER_PAGE = 50;

type Source = { id: number; startDate: string };
export type ReviewGroup = { reason: string; total: number; months: Array<{ month: string; n: number }> };

/** Bills from before the sales date aren't read any more, so they can't clear and aren't listed. */
const held = (source: Source) =>
  and(eq(tallyReceipts.sourceId, source.id), eq(tallyReceipts.status, "review"), gte(tallyReceipts.saleDate, source.startDate));

const monthSql = sql<string>`to_char(${tallyReceipts.saleDate}, 'YYYY-MM')`;
const reasonSql = sql<string>`coalesce(${tallyReceipts.issue}, 'Check this bill in Tally.')`;

/** Most bills first; the newest month first within a reason. */
export async function reviewGroups(db: DbOrTx, source: Source): Promise<ReviewGroup[]> {
  const rows = await db.select({ reason: reasonSql, month: monthSql, n: count() }).from(tallyReceipts)
    .where(held(source)).groupBy(sql`1`, sql`2`).orderBy(sql`2 desc`);
  const groups = new Map<string, ReviewGroup>();
  for (const { reason, month, n } of rows) {
    const group = groups.get(reason) ?? { reason, total: 0, months: [] };
    group.total += n;
    group.months.push({ month, n });
    groups.set(reason, group);
  }
  return [...groups.values()].sort((a, b) => b.total - a.total || a.reason.localeCompare(b.reason));
}

export async function reviewBills(db: DbOrTx, source: Source, reason: string, month: string, page: number) {
  const current = Math.max(1, Math.trunc(page) || 1);
  return db.select({ id: tallyReceipts.id, bill: tallyReceipts.billNo, date: tallyReceipts.saleDate }).from(tallyReceipts)
    .where(and(held(source), sql`${reasonSql} = ${reason}`, sql`${monthSql} = ${month}`))
    .orderBy(desc(tallyReceipts.saleDate), asc(tallyReceipts.billNo), asc(tallyReceipts.id))
    .limit(REVIEW_PER_PAGE).offset((current - 1) * REVIEW_PER_PAGE);
}
