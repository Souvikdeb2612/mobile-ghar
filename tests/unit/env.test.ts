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
