"use server";

import { revalidatePath } from "next/cache";
import { formatPlainDate } from "@/lib/dates";
import { parseRupeesToPaise } from "@/lib/money";
import { handleAction, type FormState } from "@/server/action";
import { getDb } from "@/server/db";
import { UserError } from "@/server/errors";
import { triggerDispatch } from "@/server/jobs/boss";
import { closePlan, getPlanDetail, reopenPlan, setPlanArchived, updatePaidAmount } from "@/server/services/emis";
import { getSetting } from "@/server/settings";
import { actionUser, toActor } from "@/server/session";
import { whatsappConfig } from "@/server/whatsapp/config";
import { requestManualReminder } from "@/server/whatsapp/queue";

function planId(formData: FormData): number {
  const id = Number(formData.get("planId"));
  if (!Number.isInteger(id) || id <= 0) throw new UserError("Reload the page and try again.");
  return id;
}

function refresh(customerId?: number, id?: number) {
  if (customerId) revalidatePath(`/customers/${customerId}`);
  if (id) revalidatePath(`/emis/${id}`);
  revalidatePath("/emis");
}

export async function updatePaidAction(_prev: FormState, formData: FormData): Promise<FormState> {
  return handleAction(async () => {
    const actor = toActor(await actionUser("editRecords"));
    const id = planId(formData);
    const db = getDb();
    const before = await getPlanDetail(db, id);
    if (!before) throw new UserError("That EMI plan doesn't exist.");
    let paid: number | null;
    if (formData.get("addOne") === "1") {
      paid = Math.min(before.plan.paidAmountPaise + before.plan.emiAmountPaise, before.plan.emiAmountPaise * before.plan.tenureMonths);
    } else {
      paid = parseRupeesToPaise(String(formData.get("paidAmount") ?? ""));
      if (paid === null) throw new UserError("Enter the total amount paid so far, in rupees.", "paidAmount");
    }
    await updatePaidAmount(db, actor, id, paid);
    const after = (await getPlanDetail(db, id))!;
    refresh(after.customer.id, id);
    return {
      ok: true,
      message:
        after.plan.status === "closed"
          ? "Paid amount saved. The plan is fully paid and now closed."
          : `Paid amount saved. Next due ${formatPlainDate(after.plan.nextDueDate)}.`,
    };
  }, formData);
}

export async function sendReminderAction(_prev: FormState, formData: FormData): Promise<FormState> {
  return handleAction(async () => {
    const actor = toActor(await actionUser("sendReminder"));
    const id = planId(formData);
    const db = getDb();
    const messaging = await getSetting(db, "messaging");
    await db.transaction((tx) => requestManualReminder(tx, actor, id, messaging));
    await triggerDispatch();
    const plan = await getPlanDetail(db, id);
    refresh(plan?.customer.id, id);
    const mode = whatsappConfig().mode;
    return {
      ok: true,
      message:
        mode === "dry_run"
          ? "Reminder recorded. WhatsApp is in dry-run mode, so nothing was sent."
          : "Reminder queued. It goes out within a minute; its status shows on the customer page.",
    };
  });
}

export async function closePlanAction(_prev: FormState, formData: FormData): Promise<FormState> {
  return handleAction(async () => {
    const actor = toActor(await actionUser("archive"));
    const id = planId(formData);
    await closePlan(getDb(), actor, id, String(formData.get("reason") ?? ""));
    const plan = await getPlanDetail(getDb(), id);
    refresh(plan?.customer.id, id);
    return { ok: true, message: "Plan closed. No more reminders will be sent for it." };
  }, formData);
}

export async function reopenPlanAction(_prev: FormState, formData: FormData): Promise<FormState> {
  return handleAction(async () => {
    const actor = toActor(await actionUser("archive"));
    const id = planId(formData);
    await reopenPlan(getDb(), actor, id);
    const plan = await getPlanDetail(getDb(), id);
    refresh(plan?.customer.id, id);
    return { ok: true, message: "Plan reopened." };
  });
}

export async function archivePlanAction(_prev: FormState, formData: FormData): Promise<FormState> {
  return handleAction(async () => {
    const actor = toActor(await actionUser("archive"));
    const id = planId(formData);
    const archive = formData.get("archive") === "1";
    await setPlanArchived(getDb(), actor, id, archive);
    const plan = await getPlanDetail(getDb(), id);
    refresh(plan?.customer.id, id);
    return { ok: true, message: archive ? "Plan archived." : "Plan restored." };
  });
}
