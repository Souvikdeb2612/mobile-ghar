import { expect, test } from "@playwright/test";
import { noHorizontalScroll, signIn, STAFF } from "./helpers";

test("EMI Care stays inside the app while Tally filters remain available", async ({ page }) => {
  const care = "/emis";
  await signIn(page, STAFF);
  await page.goto("/emis?view=week");
  await expect(page.getByRole("search", { name: "Filter EMIs" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Open EMI Care" })).toHaveAttribute("href", care);
  await noHorizontalScroll(page);
  await page.locator('a[href="/emis"]:visible').first().click();
  await expect(page).toHaveURL(/\/emis$/);
  await expect(page.getByText("Ask the owner to assign your store.")).toBeVisible();
});
