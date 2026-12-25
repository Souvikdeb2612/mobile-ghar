/**
 * Queues EMI reminders (SPEC §3.4). Messages are written with status
 * "queued"; the dispatcher sends them, paced within the daily limit.
 */
import { and, eq, gte, sql } from "drizzle-orm";
import { customerLabel } from "@/lib/customer-name";
import { formatPlainDate, type PlainDate } from "@/lib/dates";
import { nextInstalmentNo } from "@/lib/emi";
import { estimateCostPaise, formatPaiseNumber } from "@/lib/money";
import { maskMobile } from "@/lib/phone";
import { cleanParam } from "@/lib/templates";
import type { Actor } from "../actor";
import { audit } from "../audit";
import type { DbOrTx } from "../db";
import { brands, customers, emiPlans, emiReminders, lenders, messages, purchases, type TemplateVariableSource } from "../db/schema";
import { NotFoundError, UserError } from "../errors";
import { describePurchase } from "../services/purchases";
import { resolveTemplate, type Template } from "../services/templates";
import type { SettingValue } from "../settings";

export async function loadReminderContext(tx: DbOrTx, planId: number, lock = false) {
  const query = tx
    .select({
      plan: emiPlans,
      purchase: purchases,
      customer: customers,
      lenderName: lenders.name,
      brandName: brands.name,
    })
    .from(emiPlans)
    .innerJoin(purchases, eq(purchases.id, emiPlans.purchaseId))
    .innerJoin(customers, eq(customers.id, purchases.customerId))
    .innerJoin(lenders, eq(lenders.id, emiPlans.lenderId))
    .leftJoin(brands, eq(brands.id, purchases.brandId))
    .where(eq(emiPlans.id, planId));
  const [row] = lock ? await query.for("update", { of: emiPlans }) : await query;
  return row ?? null;
}

export type ReminderContext = NonNullable<Awaited<ReturnType<typeof loadReminderContext>>>;

/** Why no reminder can be sent for this plan right now, or null. */
export function reminderBlocker(ctx: ReminderContext): string | null {
  if (ctx.customer.optedOutAt) return "This customer has opted out of WhatsApp messages.";
  if (!ctx.customer.remindersOptIn) return "This customer hasn't agreed to EMI reminders on WhatsApp. Tick it on their page once they agree.";
  if (!ctx.customer.name) return "This customer's name isn't added yet. Add it on their page first.";
  if (ctx.customer.archivedAt || ctx.purchase.archivedAt || ctx.plan.archivedAt) return "This record is archived.";
  if (ctx.plan.status !== "active") return "This EMI plan is closed.";
  if (!ctx.plan.nextDueDate) return "Every instalment is recorded as paid.";
  return null;
}

export function reminderParams(template: Template, ctx: ReminderContext, dueDate: PlainDate): string[] {
  const values: Record<TemplateVariableSource, string> = {
    customer_name: customerLabel(ctx.customer.name),
    phone_model: describePurchase({ brandName: ctx.brandName, model: ctx.purchase.model }),
    emi_amount: formatPaiseNumber(ctx.plan.emiAmountPaise),
    due_date: formatPlainDate(dueDate),
    lender: ctx.lenderName,
    text: "",
  };
  return template.variables.map((v) => cleanParam(values[v.source]));
}

export type QueueResult =
  | { queued: true; messageId: number }
  | { queued: false; reason: "blocked" | "duplicate" | "no_template"; detail: string };

/**
 * Queues one reminder for the plan's next unpaid instalment. Automatic kinds
 * ("first", "second") are unique per instalment; "manual" ones are always
 * recorded. Must run inside a transaction.
 */
export async function queueReminder(
  tx: DbOrTx,
  actor: Actor,
  planId: number,
  kind: "first" | "second" | "manual",
  messaging: SettingValue<"messaging">,
  now = new Date(),
): Promise<QueueResult> {
  const ctx = await loadReminderContext(tx, planId, kind === "manual");
  if (!ctx) throw new NotFoundError("That EMI plan doesn't exist.");
  const blocker = reminderBlocker(ctx);
  if (blocker) return { queued: false, reason: "blocked", detail: blocker };

  const instalmentNo = nextInstalmentNo(ctx.plan)!;
  const dueDate = ctx.plan.nextDueDate!;
  const template = await resolveTemplate(tx, "emi_reminder", ctx.customer.language);
  if (!template) {
    return {
      queued: false,
      reason: "no_template",
      detail: "No EMI reminder template is registered yet. The admin can add one in Settings → Templates.",
    };
  }

  if (kind === "manual") {
    const [recent] = await tx
      .select({ id: emiReminders.id })
      .from(emiReminders)
      .where(
        and(
          eq(emiReminders.emiPlanId, planId),
          eq(emiReminders.kind, "manual"),
          gte(emiReminders.createdAt, new Date(now.getTime() - 10 * 60_000)),
        ),
      );
    if (recent) return { queued: false, reason: "duplicate", detail: "A reminder for this EMI was sent in the last 10 minutes." };
  }

  if (kind !== "manual") {
    // Once per due date too: changing the EMIs paid in advance renumbers instalments, not their dates.
    const [sameDate] = await tx
      .select({ id: emiReminders.id })
      .from(emiReminders)
      .where(and(eq(emiReminders.emiPlanId, planId), eq(emiReminders.kind, kind), eq(emiReminders.dueDate, dueDate)));
    if (sameDate) return { queued: false, reason: "duplicate", detail: "This reminder has already been sent." };
  }

  const inserted = await tx
    .insert(emiReminders)
    .values({ emiPlanId: planId, instalmentNo, dueDate, kind, createdBy: actor.id })
    .onConflictDoNothing({
      target: [emiReminders.emiPlanId, emiReminders.instalmentNo, emiReminders.kind],
      where: sql`kind <> 'manual'`,
    })
    .returning({ id: emiReminders.id });
  if (!inserted[0]) return { queued: false, reason: "duplicate", detail: "This reminder has already been sent." };

  const [message] = await tx
    .insert(messages)
    .values({
      customerId: ctx.customer.id,
      templateId: template.id,
      emiPlanId: planId,
      category: "utility",
      toMobile: ctx.customer.mobile,
      language: template.language,
      params: { body: reminderParams(template, ctx, dueDate) },
      estCostPaise: estimateCostPaise(1, messaging.pricesMillipaise.utility, messaging.gstBasisPoints),
      createdBy: actor.id,
    })
    .returning({ id: messages.id });
  await tx.update(emiReminders).set({ messageId: message!.id }).where(eq(emiReminders.id, inserted[0].id));

  if (kind === "manual") {
    await audit(tx, actor, {
      action: "reminder.requested",
      entity: "emi_plan",
      entityId: planId,
      customerId: ctx.customer.id,
      after: {
        instalmentNo,
        dueDate,
        template: template.metaName,
        language: template.language,
        to: maskMobile(ctx.customer.mobile),
      },
    });
  }
  return { queued: true, messageId: message!.id };
}

/** Manual "Send reminder" (SPEC §3.4): throws a UserError when it can't be sent. */
export async function requestManualReminder(
  tx: DbOrTx,
  actor: Actor,
  planId: number,
  messaging: SettingValue<"messaging">,
): Promise<number> {
  const result = await queueReminder(tx, actor, planId, "manual", messaging);
  if (!result.queued) throw new UserError(result.detail);
  return result.messageId;
}
