/**
 * Sends queued messages (SPEC §3.4, docs/whatsapp.md):
 * - reminders before offers;
 * - never more new recipients in 24 hours than the daily messaging limit;
 * - checks opt-outs, closed plans and payments again just before sending;
 * - honours WHATSAPP_SEND_MODE (dry-run, allowlist or live).
 * Only one dispatcher runs at a time (advisory lock).
 */
import { and, asc, eq, isNull, lte, or, sql } from "drizzle-orm";
import { istDateOf } from "@/lib/dates";
import { maskMobile } from "@/lib/phone";
import { SYSTEM_ACTOR, type Actor } from "../actor";
import { audit } from "../audit";
import type { Db, DbOrTx } from "../db";
import { ref } from "../db/sql";
import { campaigns, customers, emiPlans, emiReminders, messages, messageTemplates, purchases } from "../db/schema";
import { errorMessage, log } from "../log";
import { getSetting } from "../settings";
import { graphSender, type Sender } from "./client";
import { gupshupSender } from "./gupshup";
import { whatsappConfig, type SendMode } from "./config";

type Message = typeof messages.$inferSelect;

export const MAX_SEND_ATTEMPTS = 6;
const RETRY_MINUTES = [1, 5, 15, 60, 180, 360];
const LEASE_MINUTES = 10;

export type DispatchSummary = { sent: number; skipped: number; failed: number; retrying: number; heldByLimit: boolean };

type Claim =
  | { kind: "empty" | "limit" | "skipped" | "retrying" | "failed" }
  | { kind: "send"; message: Message; template: typeof messageTemplates.$inferSelect; mode: SendMode };

async function skipReason(tx: DbOrTx, m: Message, now: Date): Promise<[string, string] | null> {
  const [customer] = await tx
    .select({
      optedOutAt: customers.optedOutAt,
      archivedAt: customers.archivedAt,
      offersOptIn: customers.offersOptIn,
      remindersOptIn: customers.remindersOptIn,
      mobile: customers.mobile,
    })
    .from(customers)
    .where(eq(customers.id, m.customerId));
  if (!customer) return ["missing_customer", "Customer not found"];
  if (customer.optedOutAt) return ["opted_out", "Customer opted out"];
  if (customer.archivedAt) return ["archived", "Customer archived"];
  if (customer.mobile !== m.toMobile) {
    // Staff corrected the number after this was queued: send to the current one.
    await tx.update(messages).set({ toMobile: customer.mobile }).where(eq(messages.id, m.id));
    m.toMobile = customer.mobile;
  }

  if (m.category === "marketing") {
    if (!customer.offersOptIn) return ["not_opted_in", "Customer hasn't agreed to offers"];
    if (m.campaignId) {
      const [c] = await tx.select({ status: campaigns.status }).from(campaigns).where(eq(campaigns.id, m.campaignId));
      if (c?.status === "cancelled") return ["campaign_cancelled", "Offer cancelled"];
    }
  }

  if (m.emiPlanId) {
    if (!customer.remindersOptIn) return ["no_reminder_consent", "Customer hasn't agreed to EMI reminders"];
    const [row] = await tx
      .select({ plan: emiPlans, purchaseArchivedAt: purchases.archivedAt })
      .from(emiPlans)
      .innerJoin(purchases, eq(purchases.id, emiPlans.purchaseId))
      .where(eq(emiPlans.id, m.emiPlanId));
    const plan = row?.plan;
    if (!plan || plan.archivedAt) return ["plan_archived", "EMI plan archived"];
    if (row.purchaseArchivedAt) return ["archived", "Purchase archived"];
    if (plan.status !== "active") return ["plan_closed", "EMI plan closed"];
    const [reminder] = await tx
      .select({ dueDate: emiReminders.dueDate, kind: emiReminders.kind })
      .from(emiReminders)
      .where(eq(emiReminders.messageId, m.id));
    if (reminder) {
      if (plan.nextDueDate !== reminder.dueDate) return ["already_paid", "Instalment recorded as paid before sending"];
      if (reminder.kind !== "manual" && reminder.dueDate < istDateOf(now)) {
        return ["past_due", "Due date passed before the reminder could be sent"];
      }
    }
  }
  return null;
}

/** True when sending to this number stays within the daily limit of new recipients. */
async function withinDailyLimit(tx: DbOrTx, toMobile: string, dailyLimit: number, now: Date): Promise<boolean> {
  const since = new Date(now.getTime() - 24 * 3_600_000);
  const [row] = await tx
    .select({
      recipients: sql<number>`count(distinct ${messages.toMobile})::int`,
      already: sql<boolean>`coalesce(bool_or(${messages.toMobile} = ${toMobile}), false)`,
    })
    .from(messages)
    .where(and(sql`${messages.status} in ('sent', 'delivered', 'read')`, sql`${messages.sentAt} > ${since}`));
  if (row?.already) return true;
  return (row?.recipients ?? 0) < dailyLimit;
}

async function recordOutcome(
  tx: DbOrTx,
  m: Message,
  status: "sent" | "failed" | "skipped",
  fields: Partial<Message>,
  templateName: string,
) {
  await tx
    .update(messages)
    .set({ status, nextAttemptAt: null, ...fields })
    .where(eq(messages.id, m.id));
  const actor: Actor = m.createdBy ? { id: m.createdBy, role: "system", name: "" } : SYSTEM_ACTOR;
  await audit(tx, actor, {
    action: `message.${status}`,
    entity: "message",
    entityId: m.id,
    customerId: m.customerId,
    after: {
      template: templateName,
      language: m.language,
      category: m.category,
      to: maskMobile(m.toMobile),
      status,
      ...(fields.errorCode ? { reason: fields.errorCode } : {}),
      ...(fields.sendMode ? { mode: fields.sendMode } : {}),
      ...(m.campaignId ? { campaignId: m.campaignId } : {}),
    },
  });
}

async function claimNext(db: Db, now: Date, mode: SendMode, allowlist: string[], hasSender: boolean, dailyLimit: number, production: boolean): Promise<Claim> {
  return db.transaction(async (tx) => {
    const [m] = await tx
      .select()
      .from(messages)
      .where(and(eq(messages.status, "queued"), production ? isNull(messages.emiPlanId) : undefined, or(isNull(messages.nextAttemptAt), lte(messages.nextAttemptAt, now))))
      .orderBy(sql`case when ${messages.category} = 'utility' then 0 else 1 end`, asc(messages.createdAt), asc(messages.id))
      .limit(1)
      .for("update", { skipLocked: true });
    if (!m) return { kind: "empty" };
    const [template] = await tx.select().from(messageTemplates).where(eq(messageTemplates.id, m.templateId));

    const skip = await skipReason(tx, m, now);
    if (skip) {
      await recordOutcome(tx, m, "skipped", { errorCode: skip[0], errorTitle: skip[1], sendMode: mode }, template!.metaName);
      return { kind: "skipped" };
    }
    if (!(await withinDailyLimit(tx, m.toMobile, dailyLimit, now))) return { kind: "limit" };

    if (mode === "dry_run") {
      await recordOutcome(tx, m, "skipped", { errorCode: "dry_run", errorTitle: "Dry run: not sent to WhatsApp", sendMode: mode }, template!.metaName);
      return { kind: "skipped" };
    }
    if (mode === "allowlist" && !allowlist.includes(m.toMobile)) {
      await recordOutcome(
        tx,
        m,
        "skipped",
        { errorCode: "not_allowlisted", errorTitle: "Test mode: number not on the test allowlist", sendMode: mode },
        template!.metaName,
      );
      return { kind: "skipped" };
    }

    const attempts = m.attempts + 1;
    if (!hasSender) {
      if (attempts >= MAX_SEND_ATTEMPTS) {
        await recordOutcome(
          tx,
          m,
          "failed",
          { attempts, errorCode: "not_configured", errorTitle: "WhatsApp API settings are missing", failedAt: now, sendMode: mode },
          template!.metaName,
        );
        return { kind: "failed" };
      }
      await tx
        .update(messages)
        .set({
          attempts,
          nextAttemptAt: new Date(now.getTime() + RETRY_MINUTES[attempts - 1]! * 60_000),
          errorCode: "not_configured",
          errorTitle: "WhatsApp API settings are missing",
        })
        .where(eq(messages.id, m.id));
      return { kind: "retrying" };
    }

    // Lease the message so a crash mid-send doesn't leave it locked forever.
    await tx
      .update(messages)
      .set({ attempts, nextAttemptAt: new Date(now.getTime() + LEASE_MINUTES * 60_000) })
      .where(eq(messages.id, m.id));
    return { kind: "send", message: { ...m, attempts }, template: template!, mode };
  });
}

/** The sender for the configured provider, or null while its settings are missing. */
export function configuredSender(cfg: ReturnType<typeof whatsappConfig>): Sender | null {
  if (cfg.provider === "gupshup") return cfg.gupshup ? gupshupSender(cfg.gupshup) : null;
  return cfg.api ? graphSender(cfg.api) : null;
}

export async function dispatchMessages(
  db: Db,
  opts: { sender?: Sender | null; now?: () => Date; maxMessages?: number } = {},
): Promise<DispatchSummary> {
  const cfg = whatsappConfig();
  const sender = opts.sender !== undefined ? opts.sender : configuredSender(cfg);
  const clock = opts.now ?? (() => new Date());
  const summary: DispatchSummary = { sent: 0, skipped: 0, failed: 0, retrying: 0, heldByLimit: false };

  const lock = await db.$client.connect();
  try {
    const { rows } = await lock.query<{ ok: boolean }>("select pg_try_advisory_lock(hashtext('mobile-ghar:dispatch')) as ok");
    if (!rows[0]?.ok) return summary;
    try {
      const messaging = await getSetting(db, "messaging");
      for (let i = 0; i < (opts.maxMessages ?? 500); i++) {
        const now = clock();
        const claim = await claimNext(db, now, cfg.mode, cfg.allowlist, sender !== null, messaging.dailyLimit, opts.sender === undefined);
        if (claim.kind === "empty") break;
        if (claim.kind === "limit") {
          summary.heldByLimit = true;
          break;
        }
        if (claim.kind !== "send") {
          summary[claim.kind] += 1;
          continue;
        }
        const { message: m, template } = claim;
        const header =
          template.headerType !== "none" && m.params.headerMediaUrl
            ? { type: template.headerType, link: m.params.headerMediaUrl }
            : undefined;
        const outcome = await sender!({
          to: m.toMobile,
          templateName: template.metaName,
          languageCode: template.metaLanguageCode,
          gupshupTemplateId: template.gupshupTemplateId,
          bodyParams: m.params.body,
          header,
        }).catch((err: unknown) => ({ ok: false as const, retryable: true, code: "exception", title: errorMessage(err) }));

        await db.transaction(async (tx) => {
          const at = clock();
          if (outcome.ok) {
            await recordOutcome(
              tx,
              m,
              "sent",
              { wamid: outcome.wamid, sentAt: at, sendMode: claim.mode, errorCode: null, errorTitle: null },
              template.metaName,
            );
            summary.sent += 1;
          } else if (outcome.retryable && m.attempts < MAX_SEND_ATTEMPTS) {
            await tx
              .update(messages)
              .set({
                nextAttemptAt: new Date(at.getTime() + RETRY_MINUTES[m.attempts - 1]! * 60_000),
                errorCode: outcome.code,
                errorTitle: outcome.title,
              })
              .where(eq(messages.id, m.id));
            summary.retrying += 1;
          } else {
            await recordOutcome(
              tx,
              m,
              "failed",
              { errorCode: outcome.code, errorTitle: outcome.title, failedAt: at, sendMode: claim.mode },
              template.metaName,
            );
            summary.failed += 1;
          }
        });
        if (!outcome.ok) log.warn("WhatsApp send failed", { messageId: m.id, code: outcome.code, retryable: outcome.retryable });
      }
      await refreshCampaignStatuses(db, clock());
    } finally {
      await lock.query("select pg_advisory_unlock(hashtext('mobile-ghar:dispatch'))");
    }
  } finally {
    lock.release();
  }
  if (summary.sent || summary.failed || summary.skipped || summary.heldByLimit) log.info("Dispatch finished", summary);
  return summary;
}

export async function refreshCampaignStatuses(db: DbOrTx, now = new Date()) {
  await db
    .update(campaigns)
    .set({ status: "sending" })
    .where(
      and(
        eq(campaigns.status, "queued"),
        sql`exists (select 1 from messages m where m.campaign_id = ${ref(campaigns.id)} and m.status <> 'queued')`,
      ),
    );
  await db
    .update(campaigns)
    .set({ status: "done", completedAt: now })
    .where(
      and(
        sql`${campaigns.status} in ('queued', 'sending')`,
        sql`not exists (select 1 from messages m where m.campaign_id = ${ref(campaigns.id)} and m.status = 'queued')`,
      ),
    );
}
