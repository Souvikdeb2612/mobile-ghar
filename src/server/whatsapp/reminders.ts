/**
 * Automatic EMI reminders (SPEC §3.4): a set number of days before each due
 * date, from the admin's send time (IST), at most one of each kind per
 * instalment and per due date (changing the EMIs paid in advance renumbers
 * instalments, not their dates), and only to customers who agreed to EMI
 * reminders and whose name is in the app. With more reminders than the daily limit allows, some go out a
 * few days early (see lib/reminder-plan.ts).
 */
import { and, asc, eq, gt, gte, inArray, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import { addDays, istDateOf, istMinutesOfDay, parseTimeOfDay, type PlainDate } from "@/lib/dates";
import { planRemindersForToday } from "@/lib/reminder-plan";
import { SYSTEM_ACTOR } from "../actor";
import type { Db } from "../db";
import { ref } from "../db/sql";
import { customers, emiPlans, emiReminders, messages, purchases } from "../db/schema";
import { log } from "../log";
import { getSetting } from "../settings";
import { queueReminder } from "./queue";

export const LOOKAHEAD_DAYS = 14;
/** Automatic reminders are queued only in the hours after the send time, never late at night. */
export const SEND_WINDOW_MINUTES = 180;

export type ReminderRun = { first: number; second: number; skipped: number; note?: string };

const eligible = (today: PlainDate) => [
  eq(emiPlans.status, "active"),
  isNull(emiPlans.archivedAt),
  isNull(purchases.archivedAt),
  isNull(customers.archivedAt),
  isNull(customers.optedOutAt),
  eq(customers.remindersOptIn, true),
  isNotNull(customers.name),
  gt(emiPlans.nextDueDate, today),
];

/** Instalment number of the next unpaid instalment, in SQL. */
const nextInstalmentSql = sql`(${ref(emiPlans.paidAmountPaise)} / ${ref(emiPlans.emiAmountPaise)}) + 1`;

/**
 * After switching from dry-run or test mode, reminders that were only
 * recorded (not sent) for instalments still ahead are released so the real
 * ones go out. Safe to run at every start.
 */
export async function releaseTestReminders(db: Db, mode: "dry_run" | "allowlist" | "live", today: PlainDate): Promise<number> {
  if (mode === "dry_run") return 0;
  const reasons = mode === "live" ? ["dry_run", "not_allowlisted"] : ["dry_run"];
  const released = await db
    .delete(emiReminders)
    .where(
      and(
        sql`${emiReminders.kind} <> 'manual'`,
        gte(emiReminders.dueDate, today),
        inArray(
          emiReminders.messageId,
          db
            .select({ id: messages.id })
            .from(messages)
            .where(and(eq(messages.status, "skipped"), inArray(messages.errorCode, reasons))),
        ),
      ),
    )
    .returning({ id: emiReminders.id });
  if (released.length) log.info("Released reminders recorded in test mode", { count: released.length });
  return released.length;
}

/** Skip reasons that end once the customer agrees again or an admin lifts the opt-out. */
const WITHDRAWN_REASONS = ["no_reminder_consent", "opted_out"];

/**
 * A reminder skipped because consent was withdrawn (or the customer opted
 * out) after it was queued keeps its row, which would stop that due date from
 * being reminded again. Once the customer can get reminders again, those rows
 * are released for instalments still ahead, so the next run queues a fresh
 * reminder. The skipped message stays in the message log.
 */
export async function releaseWithdrawnReminders(db: Db, today: PlainDate): Promise<number> {
  const released = await db
    .delete(emiReminders)
    .where(
      and(
        or(
          and(eq(emiReminders.kind, "first"), gt(emiReminders.dueDate, today)),
          and(eq(emiReminders.kind, "second"), gte(emiReminders.dueDate, today)),
        ),
        inArray(
          emiReminders.messageId,
          db
            .select({ id: messages.id })
            .from(messages)
            .innerJoin(customers, eq(customers.id, messages.customerId))
            .where(
              and(
                eq(messages.status, "skipped"),
                inArray(messages.errorCode, WITHDRAWN_REASONS),
                eq(customers.remindersOptIn, true),
                isNull(customers.optedOutAt),
              ),
            ),
        ),
      ),
    )
    .returning({ id: emiReminders.id });
  if (released.length) log.info("Released reminders skipped while consent was withdrawn", { count: released.length });
  return released.length;
}

export async function scheduleReminders(db: Db, now = new Date()): Promise<ReminderRun> {
  const settings = await getSetting(db, "reminders");
  const messaging = await getSetting(db, "messaging");
  const today = istDateOf(now);
  const run: ReminderRun = { first: 0, second: 0, skipped: 0 };
  const minutes = istMinutesOfDay(now);
  const start = parseTimeOfDay(settings.sendTime) ?? 600;
  if (minutes < start) return { ...run, note: `waiting for ${settings.sendTime}` };
  // Missed today (e.g. the server was down)? Tomorrow's run catches up any
  // reminder whose due date is still ahead.
  if (minutes > start + SEND_WINDOW_MINUTES) return { ...run, note: "outside today's sending window" };

  await releaseWithdrawnReminders(db, today);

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
        sql`not exists (select 1 from emi_reminders r where r.emi_plan_id = ${ref(emiPlans.id)} and r.kind = 'first' and (r.instalment_no = ${nextInstalmentSql} or r.due_date = ${ref(emiPlans.nextDueDate)}))`,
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
          eq(customers.remindersOptIn, true),
          isNotNull(customers.name),
          eq(emiPlans.nextDueDate, today),
          sql`not exists (select 1 from emi_reminders r where r.emi_plan_id = ${ref(emiPlans.id)} and r.kind = 'second' and (r.instalment_no = ${nextInstalmentSql} or r.due_date = ${ref(emiPlans.nextDueDate)}))`,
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
