/**
 * Gupshup, the Meta Business Solution Provider the shop's number is connected
 * through (docs/whatsapp.md, docs/decisions.md 2026-11-18): sending approved
 * templates with Gupshup's self-serve API, and reading its V2 callbacks.
 *
 * Callbacks are translated into the shapes the Meta webhook already handles,
 * so statuses, opt-outs and opt-ins follow one set of rules.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { e164ToWaId, maskMobile } from "@/lib/phone";
import { log } from "../log";
import type { Sender, TemplateSend } from "./client";
import type { GupshupConfig } from "./config";
import type { InboundEvent, StatusEvent } from "./webhook";

/** docs.gupshup.io → Template messages. A wrong path shows up as http_404 in the message log. */
export const GUPSHUP_TEMPLATE_URL = "https://api.gupshup.io/wa/api/v1/template/msg";

/**
 * Gupshup refuses templates to numbers it hasn't marked as opted in (error
 * 1006 or 1008). The app only sends to customers who agreed (SPEC §3.4), so
 * each recipient is marked before the send. Not in the docs we could read;
 * see docs/deploy.md section 6.
 */
export const gupshupOptInUrl = (appName: string) => `https://api.gupshup.io/sm/api/v1/app/opt/in/${encodeURIComponent(appName)}`;

export function buildGupshupTemplateForm(cfg: GupshupConfig, m: TemplateSend & { gupshupTemplateId: string }): URLSearchParams {
  const form = new URLSearchParams({
    source: e164ToWaId(cfg.source),
    destination: e164ToWaId(m.to),
    "src.name": cfg.appName,
    template: JSON.stringify({ id: m.gupshupTemplateId, params: m.bodyParams }),
  });
  if (m.header) form.set("message", JSON.stringify({ type: m.header.type, [m.header.type]: { link: m.header.link } }));
  return form;
}

async function markOptedIn(cfg: GupshupConfig, to: string, fetchImpl: typeof fetch): Promise<void> {
  try {
    const res = await fetchImpl(gupshupOptInUrl(cfg.appName), {
      method: "POST",
      headers: { apikey: cfg.apiKey, "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ user: e164ToWaId(to) }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) log.warn("Gupshup opt-in call was refused", { status: res.status, to: maskMobile(to) });
  } catch (err) {
    log.warn("Gupshup opt-in call failed", { error: err instanceof Error ? err.name : "error", to: maskMobile(to) });
  }
}

export function gupshupSender(cfg: GupshupConfig, fetchImpl: typeof fetch = fetch): Sender {
  return async (m) => {
    if (!m.gupshupTemplateId) {
      return {
        ok: false,
        retryable: true,
        code: "no_gupshup_template_id",
        title: "This template has no Gupshup template ID. Add it in Settings → Templates.",
      };
    }
    await markOptedIn(cfg, m.to, fetchImpl);
    let res: Response;
    try {
      res = await fetchImpl(GUPSHUP_TEMPLATE_URL, {
        method: "POST",
        headers: { apikey: cfg.apiKey, "Content-Type": "application/x-www-form-urlencoded" },
        body: buildGupshupTemplateForm(cfg, { ...m, gupshupTemplateId: m.gupshupTemplateId }),
        signal: AbortSignal.timeout(15_000),
      });
    } catch (err) {
      const name = err instanceof Error ? err.name : "";
      if (name === "TimeoutError" || name === "AbortError") {
        // Gupshup may have accepted it before the reply was lost; retrying could send it twice.
        return { ok: false, retryable: false, code: "timeout", title: "No reply from Gupshup in time. Not retried, in case it was sent." };
      }
      return { ok: false, retryable: true, code: "network", title: name || "Network error" };
    }
    const raw = await res.text().catch(() => "");
    type Reply = { status?: string; messageId?: string; message?: unknown };
    let json: Reply | null;
    try {
      json = JSON.parse(raw) as Reply | null;
    } catch {
      json = null;
    }
    if (res.ok && json?.status === "submitted" && typeof json.messageId === "string" && json.messageId) {
      return { ok: true, wamid: json.messageId };
    }
    const detail = typeof json?.message === "string" ? json.message : raw.slice(0, 200) || "No details";
    return {
      ok: false,
      // Server trouble, throttling and a wrong API key (which the admin can fix) are worth retrying.
      retryable: res.status >= 500 || res.status === 429 || res.status === 401 || res.status === 403,
      code: res.ok ? "gupshup_error" : `http_${res.status}`,
      title: `Gupshup: ${detail} (HTTP ${res.status})`.slice(0, 300),
    };
  };
}

/** True when the token in the callback URL matches GUPSHUP_WEBHOOK_TOKEN. */
export function gupshupTokenMatches(given: string, expected: string): boolean {
  const digest = (s: string) => createHash("sha256").update(s).digest();
  return timingSafeEqual(digest(given), digest(expected));
}

const numberish = z.union([z.number(), z.string()]);

const envelopeSchema = z.looseObject({
  type: z.string(),
  timestamp: numberish.optional(),
  payload: z.unknown(),
});

const messageEventSchema = z.looseObject({
  id: z.string().optional(),
  gsId: z.string().optional(),
  type: z.string(),
  payload: z
    .looseObject({
      ts: numberish.optional(),
      code: numberish.optional(),
      reason: z.string().optional(),
    })
    .optional(),
});

const inboundMessageSchema = z.looseObject({
  id: z.string(),
  source: z.string().optional(),
  type: z.string(),
  payload: z
    .looseObject({
      text: z.string().optional(),
      title: z.string().optional(),
    })
    .optional(),
  sender: z.looseObject({ phone: z.string().optional() }).optional(),
});

/** Seconds since the epoch as a string, from seconds or milliseconds. */
function seconds(value: number | string | undefined): string {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return String(Math.floor(Date.now() / 1000));
  return String(Math.floor(n > 1e12 ? n / 1000 : n));
}

export type GupshupEvents = { statuses: StatusEvent[]; inbound: InboundEvent[]; kind: string };

/**
 * Turns one Gupshup V2 callback into status and inbound events.
 *
 * - Delivery reports are matched on Gupshup's message id, which the send API
 *   returned and the app stored: `gsId` on sent, delivered and read, `id` on
 *   enqueued and failed. Reports more than a week old have no `gsId` and
 *   don't match, so a late read receipt is simply not recorded.
 * - "enqueued", "deleted" and other event types (user, template, account,
 *   billing) change nothing here.
 */
export function gupshupEvents(body: unknown): GupshupEvents {
  const none = (kind: string): GupshupEvents => ({ statuses: [], inbound: [], kind });
  const envelope = envelopeSchema.safeParse(body);
  if (!envelope.success) return none("unrecognised");
  const { type, timestamp, payload } = envelope.data;

  if (type === "message-event") {
    const p = messageEventSchema.safeParse(payload);
    if (!p.success) return none("unrecognised message-event");
    const e = p.data;
    const id = e.gsId ?? e.id;
    if (!id) return none(`message-event ${e.type} without an id`);
    const at = seconds(e.payload?.ts ?? timestamp);
    if (e.type === "sent" || e.type === "delivered" || e.type === "read") {
      return { statuses: [{ id, status: e.type, timestamp: at }], inbound: [], kind: `message-event ${e.type}` };
    }
    if (e.type === "failed") {
      const code = Number(e.payload?.code);
      const reason = e.payload?.reason ?? "Failed";
      return {
        statuses: [{ id, status: "failed", timestamp: at, errors: [{ code: Number.isFinite(code) ? code : 0, title: reason, message: reason }] }],
        inbound: [],
        kind: "message-event failed",
      };
    }
    return none(`message-event ${e.type}`);
  }

  if (type === "message") {
    const p = inboundMessageSchema.safeParse(payload);
    if (!p.success) return none("unrecognised message");
    const m = p.data;
    const from = m.sender?.phone ?? m.source;
    if (!from) return none("message without a sender");
    // Text, and a tap on a quick-reply button, arrive as text; list and button replies carry a title.
    const text = m.payload?.text ?? m.payload?.title;
    return {
      statuses: [],
      inbound: [
        {
          from,
          id: m.id,
          timestamp: seconds(timestamp),
          type: text !== undefined ? "text" : m.type,
          ...(text !== undefined ? { text: { body: text } } : {}),
        },
      ],
      kind: `message ${m.type}`,
    };
  }

  return none(type);
}
