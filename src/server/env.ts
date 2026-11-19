/**
 * Environment variables, validated once on first use (not at import time, so
 * `next build` works without a database).
 */
import { z } from "zod";
import { normaliseMobile } from "@/lib/phone";

const optional = z
  .string()
  .optional()
  .transform((v) => (v === undefined || v.trim() === "" ? undefined : v.trim()));

const schema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    APP_ENV: z.enum(["development", "staging", "production"]).default("development"),
    APP_URL: z.url().default("http://localhost:3000"),
    AUTH_SECRET: z.string().min(32, "AUTH_SECRET must be at least 32 characters long"),
    DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
    LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
    RUN_WORKER: z
      .enum(["true", "false"])
      .default("true")
      .transform((v) => v === "true"),
    MIGRATE_ON_START: z
      .enum(["true", "false"])
      .default("false")
      .transform((v) => v === "true"),
    BOOTSTRAP_ADMIN_USERNAME: optional,
    BOOTSTRAP_ADMIN_PASSWORD: optional,
    BOOTSTRAP_ADMIN_NAME: optional,
    // Who sends WhatsApp messages: Gupshup in production (docs/whatsapp.md), or
    // Meta's Cloud API directly, e.g. with Meta's test number.
    WHATSAPP_PROVIDER: z.enum(["meta", "gupshup"]).default("meta"),
    GUPSHUP_API_KEY: optional,
    GUPSHUP_APP_NAME: optional,
    GUPSHUP_SOURCE_NUMBER: optional,
    GUPSHUP_WEBHOOK_TOKEN: optional,
    WHATSAPP_GRAPH_API_VERSION: optional,
    WHATSAPP_WABA_ID: optional,
    WHATSAPP_PHONE_NUMBER_ID: optional,
    WHATSAPP_ACCESS_TOKEN: optional,
    WHATSAPP_APP_SECRET: optional,
    WHATSAPP_WEBHOOK_VERIFY_TOKEN: optional,
    WHATSAPP_SEND_MODE: z.enum(["dry-run", "allowlist", "live"]).default("dry-run"),
    WHATSAPP_TEST_ALLOWLIST: z.string().default(""),
  })
  .transform((env, ctx) => {
    const allowlist: string[] = [];
    for (const raw of env.WHATSAPP_TEST_ALLOWLIST.split(",")) {
      if (raw.trim() === "") continue;
      const mobile = normaliseMobile(raw);
      if (!mobile) {
        ctx.addIssue({ code: "custom", message: `WHATSAPP_TEST_ALLOWLIST has an invalid number: ${raw.trim()}` });
      } else {
        allowlist.push(mobile);
      }
    }
    // Guardrail (CLAUDE.md): only production may send live messages.
    if (env.WHATSAPP_SEND_MODE === "live" && env.APP_ENV !== "production") {
      ctx.addIssue({
        code: "custom",
        message: "WHATSAPP_SEND_MODE=live is only allowed when APP_ENV=production. Use dry-run or allowlist.",
      });
    }
    let gupshupSource: string | undefined;
    if (env.GUPSHUP_SOURCE_NUMBER) {
      gupshupSource = normaliseMobile(env.GUPSHUP_SOURCE_NUMBER) ?? undefined;
      if (!gupshupSource) ctx.addIssue({ code: "custom", message: "GUPSHUP_SOURCE_NUMBER isn't a valid mobile number" });
    }
    // The token is the only proof a callback came from Gupshup, which doesn't sign them.
    if (env.GUPSHUP_WEBHOOK_TOKEN && !/^[A-Za-z0-9_-]{24,128}$/.test(env.GUPSHUP_WEBHOOK_TOKEN)) {
      ctx.addIssue({
        code: "custom",
        message: "GUPSHUP_WEBHOOK_TOKEN must be 24 to 128 letters, digits, - or _ (e.g. openssl rand -hex 24)",
      });
    }
    return { ...env, whatsappAllowlist: allowlist, gupshupSource };
  });

export type Env = z.output<typeof schema>;

let cached: Env | undefined;

export function getEnv(): Env {
  if (!cached) {
    const parsed = schema.safeParse(process.env);
    if (!parsed.success) {
      const details = parsed.error.issues.map((i) => `- ${i.path.join(".") || "env"}: ${i.message}`).join("\n");
      throw new Error(`Invalid environment configuration:\n${details}`);
    }
    cached = parsed.data;
  }
  return cached;
}

/** For tests that change process.env. */
export function resetEnvCache() {
  cached = undefined;
}
