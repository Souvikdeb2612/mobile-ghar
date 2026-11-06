/**
 * Automatic EMI reminders (SPEC §3.4): a set number of days before each due
 * date, from the admin's send time (IST), at most one of each kind per
 * instalment. With more reminders than the daily limit allows, some go out a
 * few days early (see lib/reminder-plan.ts).
 */
import { and, asc, eq, gt, isNull, lte, sql } from "drizzle-orm";
import { addDays, istDateOf, istMinutesOfDay, parseTimeOfDay, type PlainDate } from "@/lib/dates";
import { planRemindersForToday } from "@/lib/reminder-plan";
import { SYSTEM_ACTOR } from "../actor";
import type { Db } from "../db";
import { ref } from "../db/sql";
import { customers, emiPlans, purchases } from "../db/schema";
import { log } from "../log";
import { getSetting } from "../settings";
import { queueReminder } from "./queue";

export const LOOKAHEAD_DAYS = 14;

export type ReminderRun = { first: number; second: number; skipped: number; note?: string };

const eligible = (today: PlainDate) => [
  eq(emiPlans.status, "active"),
  isNull(emiPlans.archivedAt),
  isNull(purchases.archivedAt),
  isNull(customers.archivedAt),
  isNull(customers.optedOutAt),
  gt(emiPlans.nextDueDate, today),
];

/** Instalment number of the next unpaid instalment, in SQL. */
const nextInstalmentSql = sql`(${ref(emiPlans.paidAmountPaise)} / ${ref(emiPlans.emiAmountPaise)}) + 1`;

export async function scheduleReminders(db: Db, now = new Date()): Promise<ReminderRun> {
  const settings = await getSetting(db, "reminders");
  const messaging = await getSetting(db, "messaging");
  const today = istDateOf(now);
  const run: ReminderRun = { first: 0, second: 0, skipped: 0 };
  if (istMinutesOfDay(now) < (parseTimeOfDay(settings.sendTime) ?? 600)) {
    return { ...run, note: `waiting for ${settings.sendTime}` };
  }

  // First reminders: plans due after today and within the planning window
  // that don't yet have a first reminder for their next instalment.
  const horizon = addDays(today, settings.daysBefore + LOOKAHEAD_DAYS);
  const waiting = await db
    .select({ planId: emiPlans.id, nextDueDate: emiPlans.nextDueDate })
    .from(emiPlans)
    .innerJoin(purchases, eq(purchases.id, emiPlans.purchaseId))
    .innerJoin(customers, eq(customers.id, purchases.customerId))
    .where(
      and(
        ...eligible(today),
        lte(emiPlans.nextDueDate, horizon),
        sql`not exists (select 1 from emi_reminders r where r.emi_plan_id = ${ref(emiPlans.id)} and r.kind = 'first' and r.instalment_no = ${nextInstalmentSql})`,
      ),
    )
    .orderBy(asc(emiPlans.nextDueDate), asc(emiPlans.id));

  const byTarget = new Map<PlainDate, number[]>();
  for (const w of waiting) {
    const target = addDays(w.nextDueDate!, -settings.daysBefore);
    const key = target < today ? today : target;
    byTarget.set(key, [...(byTarget.get(key) ?? []), w.planId]);
  }
  const plan = planRemindersForToday(
    today,
    new Map([...byTarget].map(([k, ids]) => [k, ids.length])),
    messaging.dailyLimit,
  );
  const toQueue = [...plan.entries()].flatMap(([target, n]) => (byTarget.get(target) ?? []).slice(0, n));

  let missingTemplate = false;
  for (const planId of toQueue) {
    const result = await db.transaction((tx) => queueReminder(tx, SYSTEM_ACTOR, planId, "first", messaging, now));
    if (result.queued) run.first += 1;
    else {
      run.skipped += 1;
      if (result.reason === "no_template") missingTemplate = true;
    }
  }

  // Optional second reminder on the due date itself.
  if (settings.secondOnDueDate) {
    const dueToday = await db
      .select({ planId: emiPlans.id })
      .from(emiPlans)
      .innerJoin(purchases, eq(purchases.id, emiPlans.purchaseId))
      .innerJoin(customers, eq(customers.id, purchases.customerId))
      .where(
        and(
          eq(emiPlans.status, "active"),
          isNull(emiPlans.archivedAt),
          isNull(purchases.archivedAt),
          isNull(customers.archivedAt),
          isNull(customers.optedOutAt),
          eq(emiPlans.nextDueDate, today),
          sql`not exists (select 1 from emi_reminders r where r.emi_plan_id = ${ref(emiPlans.id)} and r.kind = 'second' and r.instalment_no = ${nextInstalmentSql})`,
        ),
      );
    for (const { planId } of dueToday) {
      const result = await db.transaction((tx) => queueReminder(tx, SYSTEM_ACTOR, planId, "second", messaging, now));
      if (result.queued) run.second += 1;
      else {
        run.skipped += 1;
        if (result.reason === "no_template") missingTemplate = true;
      }
    }
  }

  if (missingTemplate) log.warn("EMI reminders waiting: no reminder template is registered");
  if (run.first || run.second) log.info("Reminders queued", { ...run });
  return run;
}
