import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";
import { test } from "./test";

async function demo(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Try the demo" }).click();
  await expect(page.getByLabel("Page text")).toContainText("Six publishers");
}

const board = (page: Page) => page.getByRole("link", { name: "Book fair tasks" }).click();

test("an old version of a page can be restored", async ({ page }) => {
  await demo(page);
  const text = page.getByLabel("Page text");
  await text.getByText("What we want").click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Everything is gone");
  await expect(text).not.toContainText("Six publishers");

  await page.getByRole("button", { name: "Page actions" }).click();
  await page.getByRole("button", { name: "Version history" }).click();
  await expect(page.getByRole("document", { name: "Text of this version" })).toContainText("Six publishers");
  await page.getByRole("button", { name: "Restore this version" }).click();
  await expect(text).toContainText("Six publishers");
  await expect(text).not.toContainText("Everything is gone");
});

test("a deleted card comes back with Undo", async ({ page }) => {
  await demo(page);
  await board(page);
  await page.getByRole("button", { name: /Print 200 handbills/ }).click();
  await page.getByRole("button", { name: "Delete card" }).click();
  await expect(page.getByRole("button", { name: /Print 200 handbills/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByRole("region", { name: "To do" })).toContainText("Print 200 handbills");
});

test("a page can be downloaded as Markdown", async ({ page }) => {
  await demo(page);
  await page.getByRole("button", { name: "Page actions" }).click();
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download as Markdown" }).click()]);
  expect(download.suggestedFilename()).toBe("Book fair plan.md");
  const chunks: Buffer[] = [];
  for await (const chunk of await download.createReadStream()) chunks.push(chunk as Buffer);
  const markdown = Buffer.concat(chunks).toString();
  expect(markdown).toContain("# Book fair plan");
  expect(markdown).toContain("- Six publishers with a stall each");
  expect(markdown).toContain("- [x] Book the community hall");
});

test("an unknown address says so", async ({ page }) => {
  await page.goto("/nothing/here");
  await expect(page.getByRole("heading", { name: "This page does not exist" })).toBeVisible();
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`the main screens pass the accessibility checks in the ${colorScheme} theme`, async ({ browser }) => {
    const page = await (await browser.newContext({ colorScheme })).newPage();
    const check = async (name: string) => {
      const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
      expect(violations.map((v) => `${name}: ${v.id} at ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
    };
    await page.goto("/");
    await expect(page.getByLabel("Nusrat's copy of the document")).toContainText("Friday dinner");
    await check("start page");
    await demo(page);
    await check("page");
    await page.getByRole("button", { name: "Page actions" }).click();
    await page.getByRole("button", { name: "Version history" }).click();
    await expect(page.getByText(/No versions yet|Starting text/)).toBeVisible();
    await check("history");
    await page.keyboard.press("Escape");
    await board(page);
    await expect(page.getByLabel("Board title")).toBeVisible();
    await check("board");
    await page.getByRole("button", { name: /Print 200 handbills/ }).click();
    await check("card");
    await page.keyboard.press("Escape");
    await page.getByRole("link", { name: "People and settings" }).click();
    await check("settings");
  });
}
