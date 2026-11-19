import { afterEach, describe, expect, it } from "vitest";
import { getEnv, resetEnvCache } from "@/server/env";

const saved = { ...process.env };
afterEach(() => {
  process.env = { ...saved };
  resetEnvCache();
});

function setEnv(values: Record<string, string>) {
  process.env = { ...saved, DATABASE_URL: "postgres://x/y", AUTH_SECRET: "x".repeat(32), ...values };
  resetEnvCache();
}

describe("WhatsApp sending guardrail (CLAUDE.md)", () => {
  it("refuses live sending outside production", () => {
    setEnv({ WHATSAPP_SEND_MODE: "live", APP_ENV: "staging" });
    expect(() => getEnv()).toThrow(/only allowed when APP_ENV=production/);
  });

  it("allows live sending in production", () => {
    setEnv({ WHATSAPP_SEND_MODE: "live", APP_ENV: "production" });
    expect(getEnv().WHATSAPP_SEND_MODE).toBe("live");
  });

  it("normalises the test allowlist", () => {
    setEnv({ WHATSAPP_SEND_MODE: "allowlist", WHATSAPP_TEST_ALLOWLIST: "90000 12345, +919000054321" });
    expect(getEnv().whatsappAllowlist).toEqual(["+919000012345", "+919000054321"]);
  });

  it("rejects a bad allowlist entry", () => {
    setEnv({ WHATSAPP_TEST_ALLOWLIST: "12345" });
    expect(() => getEnv()).toThrow(/invalid number/);
  });
});

describe("Gupshup settings", () => {
  it("normalises the shop's number and builds the Gupshup config", async () => {
    setEnv({ WHATSAPP_PROVIDER: "gupshup", GUPSHUP_API_KEY: "key", GUPSHUP_APP_NAME: "MobileGhar", GUPSHUP_SOURCE_NUMBER: "90000 11111" });
    const { whatsappConfig } = await import("@/server/whatsapp/config");
    expect(whatsappConfig()).toMatchObject({
      provider: "gupshup",
      gupshup: { apiKey: "key", appName: "MobileGhar", source: "+919000011111" },
      gupshupWebhookToken: null,
    });
  });

  it("sends through Meta unless told otherwise", async () => {
    setEnv({});
    const { whatsappConfig } = await import("@/server/whatsapp/config");
    expect(whatsappConfig()).toMatchObject({ provider: "meta", gupshup: null });
  });

  it("rejects a bad number or a short callback token", () => {
    setEnv({ GUPSHUP_SOURCE_NUMBER: "12345" });
    expect(() => getEnv()).toThrow(/GUPSHUP_SOURCE_NUMBER/);
    setEnv({ GUPSHUP_WEBHOOK_TOKEN: "short" });
    expect(() => getEnv()).toThrow(/GUPSHUP_WEBHOOK_TOKEN/);
  });
});
