/**
 * WhatsApp webhook (SPEC §3.4): delivery statuses and inbound opt-out/opt-in
 * keywords. Message bodies are matched and then discarded; there is no inbox.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { matchKeyword } from "@/lib/keywords";
import { maskMobile, waIdToE164 } from "@/lib/phone";
import { SYSTEM_ACTOR } from "../actor";
import { audit } from "../audit";
import type { Db } from "../db";
import { customers, inboundEvents, messages, messageTemplates } from "../db/schema";
import { getSetting } from "../settings";
import { skipQueuedMessages } from "../services/customers";

/** Checks Meta's X-Hub-Signature-256 header against the raw request body. */
export function verifyWebhookSignature(rawBody: Buffer, header: string | null, appSecret: string): boolean {
  if (!header || !header.startsWith("sha256=")) return false;
  const given = header.slice("sha256=".length);
  if (!/^[0-9a-f]{64}$/i.test(given)) return false;
  const expected = createHmac("sha256", appSecret).update(rawBody).digest("hex");
  return timingSafeEqual(Buffer.from(given.toLowerCase(), "hex"), Buffer.from(expected, "hex"));
}

const statusSchema = z.object({
  id: z.string(),
  status: z.string(),
  timestamp: z.string(),
  errors: z
    .array(z.object({ code: z.number(), title: z.string().optional(), message: z.string().optional() }))
    .optional(),
});

const inboundSchema = z.object({
  from: z.string(),
  id: z.string(),
  timestamp: z.string(),
  type: z.string(),
  text: z.object({ body: z.string() }).optional(),
  button: z.object({ text: z.string().optional(), payload: z.string().optional() }).optional(),
  interactive: z
    .object({
      button_reply: z.object({ title: z.string() }).optional(),
      list_reply: z.object({ title: z.string() }).optional(),
    })
    .optional(),
});

export const webhookPayloadSchema = z.object({
  object: z.string(),
  entry: z.array(
    z.object({
      id: z.string().optional(),
      time: z.number().optional(),
      changes: z.array(
        z.object({
          field: z.string(),
          value: z.looseObject({
            statuses: z.array(statusSchema).optional(),
            messages: z.array(inboundSchema).optional(),
          }),
        }),
      ),
    }),
  ),
});

export type WebhookPayload = z.infer<typeof webhookPayloadSchema>;
export type StatusEvent = z.infer<typeof statusSchema>;
export type InboundEvent = z.infer<typeof inboundSchema>;

const RANK: Record<string, number> = { queued: 0, sent: 1, delivered: 2, read: 3 };

/** Meta's code when someone has stopped marketing messages from the business. */
export const MARKETING_STOPPED_CODE = 131050;

function timestampToDate(ts: string): Date {
  const n = Number(ts);
  return Number.isFinite(n) && n > 0 ? new Date(n * 1000) : new Date();
}

export async function applyStatus(db: Db, s: StatusEvent): Promise<"updated" | "ignored" | "unknown"> {
  return db.transaction(async (tx) => {
    const [m] = await tx.select().from(messages).where(eq(messages.wamid, s.id)).for("update");
    if (!m) return "unknown"; // e.g. sent from the WhatsApp Business app
    const at = timestampToDate(s.timestamp);

    if (s.status === "failed") {
      if (m.status === "failed" || m.status === "delivered" || m.status === "read") return "ignored";
      const error = s.errors?.[0];
      await tx
        .update(messages)
        .set({
          status: "failed",
          failedAt: at,
          errorCode: error ? String(error.code) : "unknown",
          errorTitle: (error?.message ?? error?.title ?? "Failed").slice(0, 300),
        })
        .where(eq(messages.id, m.id));
      const [template] = await tx.select({ name: messageTemplates.metaName }).from(messageTemplates).where(eq(messageTemplates.id, m.templateId));
      await audit(tx, SYSTEM_ACTOR, {
        action: "message.failed",
        entity: "message",
        entityId: m.id,
        customerId: m.customerId,
        before: { status: m.status },
        after: { status: "failed", template: template?.name, to: maskMobile(m.toMobile), reason: error ? String(error.code) : "unknown" },
      });
      if (error?.code === MARKETING_STOPPED_CODE) {
        const [c] = await tx.select().from(customers).where(eq(customers.id, m.customerId)).for("update");
        if (c?.offersOptIn) {
          await tx
            .update(customers)
            .set({ offersOptIn: false, offersOptInAt: null, offersOptInSource: null, offersWithdrawnAt: new Date() })
            .where(eq(customers.id, c.id));
          await audit(tx, SYSTEM_ACTOR, {
            action: "customer.offers_stopped",
            entity: "customer",
            entityId: c.id,
            customerId: c.id,
            before: { offersOptIn: true, offersOptInSource: c.offersOptInSource },
            after: { offersOptIn: false, reason: "Stopped marketing messages in WhatsApp" },
          });
        }
      }
      return "updated";
    }

    const rank = RANK[s.status];
    if (rank === undefined || m.status === "failed" || rank <= (RANK[m.status] ?? 0)) return "ignored";
    await tx
      .update(messages)
      .set({
        status: s.status as "sent" | "delivered" | "read",
        sentAt: m.sentAt ?? at,
        deliveredAt: rank >= 2 ? (m.deliveredAt ?? at) : m.deliveredAt,
        readAt: rank >= 3 ? at : m.readAt,
      })
      .where(eq(messages.id, m.id));
    return "updated";
  });
}

function inboundText(m: InboundEvent): string {
  return m.text?.body ?? m.button?.text ?? m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title ?? "";
}

export async function handleInbound(
  db: Db,
  m: InboundEvent,
  keywords: { optOut: string[]; optIn: string[] },
): Promise<"opted_out" | "opted_in" | "recorded" | "duplicate" | "ignored"> {
  const from = waIdToE164(m.from);
  if (!from) return "ignored";
  const text = inboundText(m);
  const optOut = matchKeyword(text, keywords.optOut);
  const optIn = optOut ? null : matchKeyword(text, keywords.optIn);
  const receivedAt = timestampToDate(m.timestamp);

  return db.transaction(async (tx) => {
    const [customer] = await tx.select().from(customers).where(eq(customers.mobile, from)).for("update");
    const inserted = await tx
      .insert(inboundEvents)
      .values({
        wamid: m.id,
        customerId: customer?.id ?? null,
        fromMobile: from,
        receivedAt,
        isOptOut: Boolean(optOut),
        isOptIn: Boolean(optIn),
        keyword: optOut ?? optIn,
      })
      .onConflictDoNothing({ target: inboundEvents.wamid })
      .returning({ id: inboundEvents.id });
    if (!inserted[0]) return "duplicate";
    if (!customer) return "recorded";

    if (optOut && !customer.optedOutAt) {
      const reason = `Replied "${optOut}" on WhatsApp`;
      await tx.update(customers).set({ optedOutAt: receivedAt, optOutReason: reason }).where(eq(customers.id, customer.id));
      await skipQueuedMessages(tx, customer.id, "opted_out");
      await audit(tx, SYSTEM_ACTOR, {
        action: "customer.opted_out",
        entity: "customer",
        entityId: customer.id,
        customerId: customer.id,
        before: { optedOutAt: null },
        after: { optedOutAt: receivedAt.toISOString(), optOutReason: reason },
      });
      return "opted_out";
    }
    if (optIn && !customer.optedOutAt && !customer.offersOptIn) {
      const source = `Replied "${optIn}" on WhatsApp`;
      await tx
        .update(customers)
        .set({ offersOptIn: true, offersOptInAt: receivedAt, offersOptInSource: source, offersWithdrawnAt: null })
        .where(eq(customers.id, customer.id));
      await audit(tx, SYSTEM_ACTOR, {
        action: "customer.opted_in",
        entity: "customer",
        entityId: customer.id,
        customerId: customer.id,
        before: { offersOptIn: false },
        after: { offersOptIn: true, offersOptInSource: source },
      });
      return "opted_in";
    }
    return "recorded";
  });
}

/** Applies delivery statuses and inbound messages, from Meta or (translated) from Gupshup. */
export async function processEvents(db: Db, statuses: StatusEvent[], inbound: InboundEvent[]) {
  const counts = { statuses: 0, inbound: 0, optOuts: 0 };
  for (const s of statuses) {
    if ((await applyStatus(db, s)) === "updated") counts.statuses += 1;
  }
  if (inbound.length === 0) return counts;
  const keywords = await getSetting(db, "keywords");
  for (const m of inbound) {
    const result = await handleInbound(db, m, keywords);
    if (result !== "duplicate" && result !== "ignored") counts.inbound += 1;
    if (result === "opted_out") counts.optOuts += 1;
  }
  return counts;
}

export async function processWebhook(db: Db, payload: WebhookPayload) {
  const statuses: StatusEvent[] = [];
  const inbound: InboundEvent[] = [];
  for (const entry of payload.entry) {
    for (const change of entry.changes) {
      if (change.field !== "messages") continue;
      statuses.push(...(change.value.statuses ?? []));
      inbound.push(...(change.value.messages ?? []));
    }
  }
  // A signed callback can arrive before EMI Care stores the send result.
  for(const entry of payload.entry){
    for(const change of entry.changes){
      if(change.field!=="message_template_status_update" || !entry.time || !entry.id)continue;
      const id=String(change.value.message_template_id??"");
      const status=String(change.value.event??"");
      if(!/^\d+$/.test(id)||!/^\d+$/.test(entry.id)||!/^[A-Z_]{2,60}$/.test(status))continue;
      await db.$client.query(`INSERT INTO care_template_events(waba,template_id,status,event_at) VALUES($1,$2,$3,$4)
      ON CONFLICT(waba,template_id) DO UPDATE SET status=excluded.status,event_at=excluded.event_at
      WHERE care_template_events.event_at<excluded.event_at OR (care_template_events.event_at=excluded.event_at AND excluded.status<>'APPROVED')`,[entry.id,id,status,entry.time*1000]);
    }
  }
  // Keep just hashed identifiers and outcome metadata; never reschedule a send here.
  for(const event of statuses){
    const rank=({sent:1,failed:2,delivered:3,read:4} as Record<string,number>)[event.status];
    if(!Number.isInteger(rank)||!event.id.startsWith("wamid.")||!/^\d{1,11}$/.test(event.timestamp))continue;
    await db.$client.query(`INSERT INTO meta_delivery_receipts(message_hash,status,precedence,event_at,failure_code)
      VALUES(sha256(convert_to($1::text,'UTF8')),$2,$3,to_timestamp($4::double precision),$5)
      ON CONFLICT(message_hash) DO UPDATE SET status=excluded.status,precedence=excluded.precedence,
      event_at=excluded.event_at,failure_code=excluded.failure_code
      WHERE meta_delivery_receipts.precedence<excluded.precedence`,
      [event.id,event.status,rank,event.timestamp,event.status==="failed"?event.errors?.[0]?.code??null:null]);
  }
  return processEvents(db, statuses, inbound);
}
