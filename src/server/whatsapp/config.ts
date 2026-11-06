import { getEnv } from "../env";

export type SendMode = "dry_run" | "allowlist" | "live";

export type GraphApiConfig = { version: string; phoneNumberId: string; token: string };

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
  return {
    mode,
    allowlist: env.whatsappAllowlist,
    api,
    appSecret: env.WHATSAPP_APP_SECRET ?? null,
    verifyToken: env.WHATSAPP_WEBHOOK_VERIFY_TOKEN ?? null,
  };
}

export const SEND_MODE_LABELS: Record<SendMode, string> = {
  dry_run: "Dry run: nothing is sent to WhatsApp",
  allowlist: "Test mode: only numbers on the test allowlist receive messages",
  live: "Live: messages go to customers",
};
