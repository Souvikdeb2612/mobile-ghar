import { expect, test } from "@playwright/test";
import { newImei, newMobile, noHorizontalScroll, signIn, STAFF } from "./helpers";

test.describe("counter work on a 360 px phone (staff)", () => {
  test("add a finance sale, find it by mobile and IMEI, record a payment and send a reminder", async ({ page }) => {
    await signIn(page, STAFF);
    await noHorizontalScroll(page);
    const mobile = newMobile();
    const imei = newImei();

    await page.getByRole("link", { name: /New customer or sale/ }).click();
    await page.getByLabel("Mobile number").fill(mobile);
    await page.getByRole("button", { name: "Continue" }).click();

    await page.getByLabel("Name", { exact: true }).fill("Playwright Customer");
    await page.getByLabel("Bill number", { exact: true }).fill(`E2E/${mobile}`);
    await page.getByLabel("Amount (₹, after discount)").fill("24,999");
    await page.getByLabel("Payment").selectOption("finance");
    await page.getByLabel("Brand").selectOption({ label: "Samsung" });
    await page.getByLabel("Model").fill("Galaxy A35");
    await page.getByLabel("IMEI 1").fill(imei);
    await page.getByLabel("Finance company").selectOption({ label: "Bajaj Finance" });
    await page.getByLabel("EMI amount (₹)").fill("2100");
    await page.getByLabel("Number of EMIs").fill("12");
    await page.getByLabel("First EMI date").fill("2030-01-31");
    await page.getByLabel("Customer agreed to get EMI reminders on WhatsApp").check();
    await expect(page.getByLabel("How they agreed to reminders")).toHaveValue("Signed at counter");
    await noHorizontalScroll(page);
    await page.getByRole("button", { name: "Save customer" }).click();

    await expect(page.getByRole("heading", { name: "Playwright Customer" })).toBeVisible();
    await expect(page.getByText("Saved.")).toBeVisible();
    await expect(page.getByText("31 Jan 2030")).toBeVisible();
    await noHorizontalScroll(page);

    // Search by mobile and by IMEI goes straight to the customer.
    for (const q of [mobile, imei]) {
      await page.goto(`/search?q=${q}`);
      await expect(page.getByRole("heading", { name: "Playwright Customer" })).toBeVisible();
    }

    // One EMI paid: the next due date moves to the end of February (31 Jan + 1 month).
    await page.getByText("Update paid amount").click();
    await page.getByRole("button", { name: /Record one EMI/ }).click();
    await expect(page.getByText("28 Feb 2030").first()).toBeVisible();

    await page.getByRole("button", { name: "Send reminder" }).click();
    await expect(page.getByText(/dry-run mode, so nothing was sent/)).toBeVisible();
  });

  test("customers who haven't agreed to reminders are listed, and get none", async ({ page }) => {
    await signIn(page, STAFF);
    await page.goto("/emis?view=consent");
    await expect(page.getByText(/haven't agreed to EMI reminders/).first()).toBeVisible();
    await noHorizontalScroll(page);
    await page.locator('a[href^="/emis/"]').first().click();
    await expect(page.getByText(/hasn't agreed to EMI reminders on WhatsApp, so none are sent/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Send reminder" })).toHaveCount(0);
    await noHorizontalScroll(page);
  });

  test("finance sales without EMI details are listed, and open the purchase to add them", async ({ page }) => {
    await signIn(page, STAFF);
    await page.goto("/emis?view=missing");
    await expect(page.getByText(/finance purchases? without EMI details/)).toBeVisible();
    await noHorizontalScroll(page);
    await page.getByText("Add EMI details").first().click();
    await expect(page).toHaveURL(/\/purchases\/\d+\/edit/);
    await expect(page.getByLabel("EMI amount (₹)")).toBeVisible();
  });

  test("a bill is found by the number at its end", async ({ page }) => {
    await signIn(page, STAFF);
    // The seed's bills look like MG/25-26/00007.
    await page.goto("/search?q=00007");
    await expect(page.getByText(/Bill MG\/\d+-\d+\/00007/).first()).toBeVisible();
  });

  test("bad input keeps what was typed and explains the problem", async ({ page }) => {
    await signIn(page, STAFF);
    await page.goto(`/customers/new?mobile=${newMobile()}`);
    await page.getByLabel("Name", { exact: true }).fill("Typo Customer");
    await page.getByLabel("Bill number", { exact: true }).fill("E2E/TYPO");
    await page.getByLabel("Amount (₹, after discount)").fill("15000");
    await page.getByLabel("IMEI 1").fill("352099001761482");
    await page.getByRole("button", { name: "Save customer" }).click();
    await expect(page.getByText(/fails the check-digit test/)).toBeVisible();
    await expect(page.getByLabel("Name", { exact: true })).toHaveValue("Typo Customer");
  });
});
