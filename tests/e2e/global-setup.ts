import { execFileSync } from "node:child_process";

/** Resets the test database and loads a small synthetic data set. */
export default function globalSetup() {
  execFileSync("npx", ["tsx", "scripts/seed.ts", "--customers=200"], {
    stdio: "inherit",
    env: { ...process.env, DATABASE_URL: process.env.TEST_DATABASE_URL },
  });
}
