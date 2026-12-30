import { expect, test } from "@playwright/test";
import { noHorizontalScroll, signIn, STAFF } from "./helpers";

test("EMI Care uses top-level sign-in while Tally filters remain available", async ({ page }) => {
  const care = "https://mobile-ghar-emi-care.dasbivash55.chatgpt.site/";
  await page.route(care + "**", route => route.fulfill({ contentType: "text/html", body: "<p>Private register</p>" }));
  await signIn(page, STAFF);
  await page.goto("/emis?view=week");
  await expect(page.getByRole("search", { name: "Filter EMIs" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Open EMI Care" })).toHaveAttribute("href", care);
  await noHorizontalScroll(page);
  await page.locator('a[href="/emis"]:visible').first().click();
  await expect(page).toHaveURL(care);
  await expect(page.getByText("Private register")).toBeVisible();
});
