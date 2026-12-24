import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";

test("an account works from sign-up to the next login", async ({ page }) => {
  test.skip(Boolean(process.env.BASE_URL), "Does not create accounts on the live site");
  const email = `${randomUUID()}@example.com`;
  const password = randomUUID();
  await page.goto("/signup");
  await page.getByLabel("Name").fill("Mim Akter");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel(/^Password/).fill(password);
  await page.getByRole("button", { name: "Create account" }).click();

  await page.getByRole("button", { name: "Add a page", exact: true }).click();
  await page.getByLabel("Page title").fill("Reading list");
  await page.getByLabel("Page text").click();
  await page.keyboard.type("/checklist");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Finish chapter two");
  await expect(page.getByRole("link", { name: "Reading list" })).toBeVisible();
  await page.waitForTimeout(1500);

  await page.getByRole("link", { name: "People and settings" }).click();
  await page.getByRole("button", { name: "Log out" }).click();
  await page.getByRole("link", { name: "Log in" }).click();
  await page.getByLabel("Email").fill(email);
  await page.getByLabel(/^Password/).fill(password);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByLabel("Page title")).toHaveValue("Reading list");
  await expect(page.getByLabel("Page text").getByRole("listitem")).toContainText("Finish chapter two");
});
