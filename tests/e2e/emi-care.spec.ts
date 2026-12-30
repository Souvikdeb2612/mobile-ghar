import { expect, test } from "@playwright/test";
import { noHorizontalScroll, signIn, STAFF } from "./helpers";

test("EMI Care opens the private live register and keeps Tally plans accessible", async ({ page }) => {
  const care = "https://mobile-ghar-emi-care.dasbivash55.chatgpt.site/";
  // Keep CI offline and independent of real customer sessions.
  await page.route(care + "**", route => route.fulfill({ contentType: "text/html", body: "<p>Private register</p>" }));
  await signIn(page, STAFF);
  await page.goto("/emis");
  await expect(page.frameLocator('iframe[title="Mobile Ghar EMI Care"]').getByText("Private register")).toBeVisible();
  await expect(page.getByRole("link", { name: "Open full screen" })).toHaveAttribute("href", care);
  await noHorizontalScroll(page);
  await page.getByRole("link", { name: "Tally plans" }).click();
  await expect(page.getByRole("search", { name: "Filter EMIs" })).toBeVisible();
});
