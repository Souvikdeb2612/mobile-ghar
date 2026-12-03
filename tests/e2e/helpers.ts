import { expect, type Page } from "@playwright/test";

export const ADMIN = { username: "admin", password: "mobileghar-admin" };
export const STAFF = { username: "staff", password: "mobileghar-staff" };

export async function signIn(page: Page, who: { username: string; password: string }) {
  await page.goto("/sign-in");
  await page.getByLabel("Username").fill(who.username);
  await page.getByLabel("Password", { exact: true }).fill(who.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: "Find a customer" })).toBeVisible();
}

/** A synthetic mobile number not used by the seed (+91 90009 xxxxx). */
export function newMobile(): string {
  return `90009${String(Math.floor(Math.random() * 100_000)).padStart(5, "0")}`;
}

/** A Luhn-valid test IMEI. */
export function newImei(): string {
  const body = `35209977${String(Math.floor(Math.random() * 1_000_000)).padStart(6, "0")}`;
  for (let d = 0; d <= 9; d++) {
    const s = body + d;
    let sum = 0;
    for (let i = 0; i < 15; i++) {
      let n = Number(s[14 - i]);
      if (i % 2) {
        n *= 2;
        if (n > 9) n -= 9;
      }
      sum += n;
    }
    if (sum % 10 === 0) return s;
  }
  throw new Error("unreachable");
}

export async function noHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}
