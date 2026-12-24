import { randomUUID } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import { test } from "./test";

const password = randomUUID();

async function signUp(page: Page) {
  const email = `${randomUUID()}@example.com`;
  await page.goto("/signup");
  await page.getByLabel("Name").fill("Mim Akter");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel(/^Password/).fill(password);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("heading", { name: "What do you want to start with?" })).toBeVisible();
  return email;
}

test.beforeEach(() => {
  test.skip(Boolean(process.env.BASE_URL), "Does not create accounts on the live site");
});

test("an account works from sign-up to the next login", async ({ page }) => {
  const email = await signUp(page);
  await page.getByRole("button", { name: /^Blank page/ }).click();
  await page.getByLabel("Page title").fill("Reading list");
  await page.getByLabel("Page text").click();
  await page.keyboard.type("/checklist");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Finish chapter two");
  await expect(page.getByRole("link", { name: "Reading list" })).toBeVisible();
  await page.waitForTimeout(1500);

  await page.getByRole("link", { name: "People and settings" }).click();
  await page.getByRole("button", { name: "Log out", exact: true }).click();
  await page.getByRole("link", { name: "Log in" }).click();
  await page.getByLabel("Email").fill(email);
  await page.getByLabel(/^Password/).fill(password);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByLabel("Page title")).toHaveValue("Reading list");
  await expect(page.getByLabel("Page text").getByRole("listitem")).toContainText("Finish chapter two");
});

test("a new workspace can start from a template", async ({ page }) => {
  await signUp(page);
  await page.getByRole("button", { name: /^Meeting notes/ }).click();
  await expect(page.getByLabel("Page title")).toHaveValue("Meeting notes");
  await expect(page.getByLabel("Page text").getByRole("heading", { name: "Decisions" })).toBeVisible();
});

test("logging out other devices reaches a page that is already open", async ({ page, browser }) => {
  const email = await signUp(page);
  const phone = await (await browser.newContext()).newPage();
  await phone.goto("/login");
  await phone.getByLabel("Email").fill(email);
  await phone.getByLabel(/^Password/).fill(password);
  await phone.getByRole("button", { name: "Log in" }).click();
  await expect(phone.getByRole("heading", { name: "What do you want to start with?" })).toBeVisible();

  await page.getByRole("link", { name: "People and settings" }).click();
  await page.getByRole("button", { name: "Log out other devices" }).click();
  await expect(page.getByText("Every other device is logged out.")).toBeVisible();
  await phone.context().setOffline(true);
  await phone.waitForTimeout(500);
  await phone.context().setOffline(false);
  await expect(phone.getByRole("heading", { name: "You were logged out." })).toBeVisible({ timeout: 20_000 });
});
