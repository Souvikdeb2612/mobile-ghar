import { existsSync } from "node:fs";
import { defineConfig, devices } from "@playwright/test";

if (existsSync(".env")) process.loadEnvFile(".env");

const PORT = 3100;
const testDatabaseUrl = process.env.TEST_DATABASE_URL;
if (!testDatabaseUrl) throw new Error("Set TEST_DATABASE_URL (see .env.example). The end-to-end tests wipe that database.");

/**
 * End-to-end flows against a production build, on the test database (reset
 * and seeded with synthetic data in global-setup). WhatsApp stays in dry-run.
 */
export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  globalSetup: "./tests/e2e/global-setup.ts",
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "phone", use: { ...devices["Pixel 7"], viewport: { width: 360, height: 780 } }, testIgnore: /admin\.spec/ },
    { name: "laptop", use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 860 } }, testMatch: /admin\.spec/ },
  ],
  webServer: {
    command: `npm run build && npm run start -- --port ${PORT}`,
    url: `http://localhost:${PORT}/api/health`,
    timeout: 300_000,
    reuseExistingServer: false,
    env: {
      DATABASE_URL: testDatabaseUrl,
      APP_URL: `http://localhost:${PORT}`,
      APP_ENV: "development",
      RUN_WORKER: "false",
      WHATSAPP_SEND_MODE: "dry-run",
      AUTH_SECRET: process.env.AUTH_SECRET ?? "e2e-secret-e2e-secret-e2e-secret-123",
    },
  },
});
