import { getEnv } from "../env";

export type SendMode = "dry_run" | "allowlist" | "live";

export type GraphApiConfig = { version: string; phoneNumberId: string; token: string };

export type GupshupConfig = { apiKey: string; appName: string; source: string };

export type WhatsappProvider = "meta" | "gupshup";

export function whatsappConfig() {
  const env = getEnv();
  const mode: SendMode = env.WHATSAPP_SEND_MODE === "dry-run" ? "dry_run" : env.WHATSAPP_SEND_MODE;
  const api: GraphApiConfig | null =
    env.WHATSAPP_GRAPH_API_VERSION && env.WHATSAPP_PHONE_NUMBER_ID && env.WHATSAPP_ACCESS_TOKEN
      ? {
          version: env.WHATSAPP_GRAPH_API_VERSION,
          phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID,
          token: env.WHATSAPP_ACCESS_TOKEN,
        }
      : null;
  const gupshup: GupshupConfig | null =
    env.GUPSHUP_API_KEY && env.GUPSHUP_APP_NAME && env.gupshupSource
      ? { apiKey: env.GUPSHUP_API_KEY, appName: env.GUPSHUP_APP_NAME, source: env.gupshupSource }
      : null;
  return {
    mode,
    provider: env.WHATSAPP_PROVIDER as WhatsappProvider,
    allowlist: env.whatsappAllowlist,
    api,
    gupshup,
    gupshupWebhookToken: env.GUPSHUP_WEBHOOK_TOKEN ?? null,
    appSecret: env.WHATSAPP_APP_SECRET ?? null,
    verifyToken: env.WHATSAPP_WEBHOOK_VERIFY_TOKEN ?? null,
  };
}

export const SEND_MODE_LABELS: Record<SendMode, string> = {
  dry_run: "Dry run: nothing is sent to WhatsApp",
  allowlist: "Test mode: only numbers on the test allowlist receive messages",
  live: "Live: messages go to customers",
};

export const PROVIDER_LABELS: Record<WhatsappProvider, string> = {
  gupshup: "Gupshup",
  meta: "Meta Cloud API (directly)",
};
