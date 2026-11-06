import { expect, test } from "@playwright/test";
import { newImei, newMobile, signIn, STAFF } from "./helpers";

test("issue a voucher from a purchase, redeem it once, and see the second attempt blocked", async ({ page }) => {
  await signIn(page, STAFF);
  const mobile = newMobile();
  const card = `E2E${mobile.slice(-5)}`;
  await page.goto(`/customers/new?mobile=${mobile}`);
  await page.getByLabel("Name", { exact: true }).fill("Voucher Customer");
  await page.getByLabel("Bill number", { exact: true }).fill(`E2E/V/${mobile}`);
  await page.getByLabel("Amount (₹, after discount)").fill("45000");
  await page.getByLabel("IMEI 1").fill(newImei());
  await page.getByRole("button", { name: "Save customer" }).click();
  await expect(page.getByRole("heading", { name: "Voucher Customer" })).toBeVisible();

  await page.getByRole("link", { name: /Issue ₹1,000 voucher/ }).click();
  await page.getByLabel("Card number", { exact: true }).fill(card);
  await page.getByRole("button", { name: /Issue ₹1,000 voucher/ }).click();
  await expect(page.getByText("Voucher issued")).toBeVisible();

  // A new accessory purchase to use it on.
  await page.goto("/customers");
  await page.goto(`/search?q=${mobile}`);
  await page.getByRole("link", { name: "Add purchase" }).click();
  await page.getByLabel("Bill number", { exact: true }).fill(`E2E/V2/${mobile}`);
  await page.getByLabel("Amount (₹, after discount)").fill("2500");
  await page.getByLabel("This is a phone").uncheck();
  await page.getByRole("button", { name: "Add purchase" }).click();
  await expect(page.getByText("Saved.")).toBeVisible();

  await page.goto(`/rewards/redeem?card=${card}`);
  await expect(page.getByText(/It earned|valid until/).first()).toBeVisible();
  await page.getByRole("button", { name: "Redeem voucher" }).click();
  await expect(page.getByText("Voucher redeemed")).toBeVisible();

  await page.goto(`/rewards/redeem?card=${card}`);
  await expect(page.getByText(/already used/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Redeem voucher" })).toHaveCount(0);
});
