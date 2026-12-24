import { expect, type Page } from "@playwright/test";
import { test } from "./test";

async function demo(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Try the demo" }).click();
  await expect(page.getByLabel("Page text")).toContainText("Six publishers");
  // The app is kept once its service worker is active.
  await page.evaluate(async () => void (await navigator.serviceWorker.ready));
  await page.waitForTimeout(800);
}

test("the workspace opens without a connection, and offline work is sent later", async ({ page, context, browser }) => {
  await demo(page);
  await page.getByRole("link", { name: "Invite" }).click();
  await page.getByRole("button", { name: "Create invite link" }).click();
  const link = await page.getByLabel(/^Invite link for/).first().inputValue();
  await page.getByRole("link", { name: "Book fair plan" }).click();
  await expect(page.getByLabel("Page text")).toContainText("Six publishers");
  await page.waitForTimeout(600);

  await context.setOffline(true);
  await page.reload();
  const text = page.getByLabel("Page text");
  await expect(text).toContainText("Six publishers");
  await text.getByText("What we want").click();
  await page.keyboard.press("End");
  await page.keyboard.type(" on the bus");

  await page.getByRole("button", { name: "Add a page", exact: true }).click();
  await page.getByRole("button", { name: "Blank page" }).click();
  await page.getByLabel("Page title").fill("Written offline");
  await page.getByLabel("Page text").click();
  await page.keyboard.type("No signal here");
  await page.waitForTimeout(1200);

  // Closing and opening the app again must not lose anything.
  await page.reload();
  await expect(page.getByLabel("Page title")).toHaveValue("Written offline");
  await expect(page.getByLabel("Page text")).toContainText("No signal here");
  await context.setOffline(false);

  const friend = await (await browser.newContext()).newPage();
  await friend.goto(new URL(link).pathname);
  await friend.getByLabel("Your name").fill("Nusrat");
  await friend.getByRole("button", { name: "Join workspace" }).click();
  await friend.getByRole("link", { name: "Written offline" }).click({ timeout: 25_000 });
  await expect(friend.getByLabel("Page text")).toContainText("No signal here", { timeout: 25_000 });

  await page.getByRole("link", { name: "Book fair plan" }).click();
  await friend.getByRole("link", { name: "Book fair plan" }).click();
  await expect(friend.getByLabel("Page text")).toContainText("What we want on the bus", { timeout: 25_000 });
});

test("logging out removes everything kept on the device", async ({ page, context }) => {
  await demo(page);
  page.on("dialog", (d) => void d.accept());
  await page.getByRole("link", { name: "People and settings" }).click();
  await page.getByRole("button", { name: "Log out", exact: true }).click();
  await expect(page.getByRole("button", { name: "Try the demo" })).toBeVisible();
  await expect.poll(async () => page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name))).toEqual([]);
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole("link", { name: "Log in" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Open your workspace" })).toHaveCount(0);
});

test("a forgotten password can be reset from the login page", async ({ page }) => {
  // The mail service is not switched on in tests. The server side has its own tests.
  await page.route("**/api/config", (r) => r.fulfill({ json: { email: true } }));
  await page.route("**/api/auth/forgot", (r) => r.fulfill({ json: { ok: true } }));
  await page.goto("/login");
  await page.getByRole("link", { name: "Forgot your password?" }).click();
  await page.getByLabel("Email").fill("mim@example.com");
  await page.getByRole("button", { name: "Send the link" }).click();
  await expect(page.getByText("If mim@example.com has an account")).toBeVisible();

  await page.goto("/reset#not-a-real-token");
  await page.getByLabel(/^New password/).fill("a long enough password");
  await page.getByRole("button", { name: "Save and log in" }).click();
  await expect(page.getByRole("alert")).toContainText("This link has expired or was already used.");
});
