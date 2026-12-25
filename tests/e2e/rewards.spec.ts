import { expect, test } from "@playwright/test";
import { newImei, newMobile, signIn, STAFF } from "./helpers";

test("issue a VIP card, take the reward from the next phone's price, and see the second attempt blocked", async ({ page }) => {
  await signIn(page, STAFF);
  const mobile = newMobile();
  const card = `E2E${mobile.slice(-5)}`;
  await page.goto(`/customers/new?mobile=${mobile}`);
  await page.getByLabel("Name", { exact: true }).fill("Voucher Customer");
  await page.getByLabel("Bill number", { exact: true }).fill(`E2E/V/${mobile}`);
  await page.getByLabel("Amount (₹, after discount)").fill("15000");
  await page.getByLabel("IMEI 1").fill(newImei());
  await page.getByRole("button", { name: "Save customer" }).click();
  await expect(page.getByRole("heading", { name: "Voucher Customer" })).toBeVisible();

  await page.getByRole("link", { name: "Issue VIP card" }).click();
  await expect(page.getByText("₹500 to ₹3,000 off, depending on its price")).toBeVisible();
  await page.getByLabel("Card number", { exact: true }).fill(card);
  await page.getByRole("button", { name: "Issue VIP card" }).click();
  await expect(page.getByText("VIP card issued")).toBeVisible();
  await expect(page.getByText("set by the price of the customer's next phone")).toBeVisible();

  // The customer picks a ₹40,999 phone: ₹1,000 off, so the bill is ₹39,999.
  await page.goto(`/rewards/redeem?card=${card}`);
  await expect(page.getByRole("button", { name: /^Redeem/ })).toHaveCount(0);
  await page.getByLabel("New phone's price before the reward (₹)").fill("9000");
  await page.getByRole("button", { name: "Work out reward" }).click();
  await expect(page.getByText(/No reward slab covers ₹9,000/)).toBeVisible();
  await page.getByLabel("New phone's price before the reward (₹)").fill("40999");
  await page.getByRole("button", { name: "Work out reward" }).click();
  await expect(page.getByText("₹1,000 off", { exact: true })).toBeVisible();
  await expect(page.getByText(/The customer pays ₹39,999/)).toBeVisible();

  // The bill isn't in the app yet. Adding it comes back here with the price kept.
  await page.getByRole("link", { name: "add the purchase for Voucher Customer" }).click();
  await page.getByLabel("Bill number", { exact: true }).fill(`E2E/V2/${mobile}`);
  await page.getByLabel("Amount (₹, after discount)").fill("39999");
  await page.getByLabel("IMEI 1").fill(newImei());
  await page.getByRole("button", { name: "Add purchase" }).click();
  await page.getByRole("button", { name: "Redeem ₹1,000 voucher" }).click();
  await expect(page.getByText("Voucher redeemed")).toBeVisible();
  await expect(page.getByText(`Bill E2E/V2/${mobile} already has the ₹1,000 reward taken off.`)).toBeVisible();

  await page.goto(`/rewards/redeem?card=${card}`);
  await expect(page.getByText(/already used/)).toBeVisible();
  await expect(page.getByRole("button", { name: /^Redeem/ })).toHaveCount(0);
});
