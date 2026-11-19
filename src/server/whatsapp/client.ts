/**
 * WhatsApp Cloud API: sending approved templates (docs/whatsapp.md). Only the
 * official API is used; never WhatsApp Web or the Business app.
 */
import { e164ToWaId } from "@/lib/phone";
import type { GraphApiConfig } from "./config";

export type TemplateSend = {
  to: string;
  templateName: string;
  languageCode: string;
  /** Gupshup's ID for the template and language; only Gupshup needs it. */
  gupshupTemplateId?: string | null;
  bodyParams: string[];
  header?: { type: "image" | "video"; link: string };
};

export type SendOutcome =
  | { ok: true; wamid: string }
  | { ok: false; retryable: boolean; code: string; title: string };

export type Sender = (message: TemplateSend) => Promise<SendOutcome>;

// Temporary conditions worth retrying later: throttling, Meta-side errors and
// configuration problems (expired token, number not registered) that an admin can fix.
const RETRYABLE_CODES = new Set([1, 2, 4, 17, 190, 341, 368, 80007, 130429, 131000, 131016, 131048, 131056, 133010]);

export function buildTemplatePayload(m: TemplateSend) {
  const components: unknown[] = [];
  if (m.header) {
    components.push({ type: "header", parameters: [{ type: m.header.type, [m.header.type]: { link: m.header.link } }] });
  }
  if (m.bodyParams.length > 0) {
    components.push({ type: "body", parameters: m.bodyParams.map((text) => ({ type: "text", text })) });
  }
  return {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: e164ToWaId(m.to),
    type: "template",
    template: { name: m.templateName, language: { code: m.languageCode }, components },
  };
}

export function graphSender(api: GraphApiConfig, fetchImpl: typeof fetch = fetch): Sender {
  return async (m) => {
    const url = `https://graph.facebook.com/${api.version}/${api.phoneNumberId}/messages`;
    let res: Response;
    try {
      res = await fetchImpl(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${api.token}`, "Content-Type": "application/json" },
        body: JSON.stringify(buildTemplatePayload(m)),
        signal: AbortSignal.timeout(15_000),
      });
    } catch (err) {
      const name = err instanceof Error ? err.name : "";
      if (name === "TimeoutError" || name === "AbortError") {
        // Meta may have accepted it before the reply was lost; retrying could send it twice.
        return { ok: false, retryable: false, code: "timeout", title: "No reply from WhatsApp in time. Not retried, in case it was sent." };
      }
      return { ok: false, retryable: true, code: "network", title: name || "Network error" };
    }
    const json = (await res.json().catch(() => null)) as
      | { messages?: Array<{ id?: string }>; error?: { code?: number; message?: string; error_data?: { details?: string } } }
      | null;
    const wamid = json?.messages?.[0]?.id;
    if (res.ok && wamid) return { ok: true, wamid };
    const code = json?.error?.code;
    return {
      ok: false,
      retryable: res.status >= 500 || res.status === 429 || (code !== undefined && RETRYABLE_CODES.has(code)),
      code: code !== undefined ? String(code) : `http_${res.status}`,
      title: (json?.error?.message ?? `HTTP ${res.status}`).slice(0, 300),
    };
  };
}
