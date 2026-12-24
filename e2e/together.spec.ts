import { expect, type Browser, type Page } from "@playwright/test";
import { test } from "./test";

/** Opens the demo as one person and joins it as a second person in a separate browser profile. */
async function twoPeople(browser: Browser, role = "Can edit") {
  const first = await (await browser.newContext()).newPage();
  await first.goto("/");
  await first.getByRole("button", { name: "Try the demo" }).click();
  await expect(first.getByLabel("Page title")).toHaveValue("Book fair plan");
  const start = first.url();

  await first.getByRole("link", { name: "Invite" }).click();
  await first.getByLabel("Role for new people").selectOption(role);
  await first.getByRole("button", { name: "Create invite link" }).click();
  const link = await first.getByLabel(/^Invite link for/).first().inputValue();

  const second = await (await browser.newContext()).newPage();
  await second.goto(new URL(link).pathname);
  await second.getByLabel("Your name").fill("Nusrat Jahan");
  await second.getByRole("button", { name: "Join workspace" }).click();
  await expect(second.getByLabel("Page title")).toHaveValue("Book fair plan");
  await first.goto(start);
  return { first, second };
}

const text = (page: Page) => page.getByLabel("Page text");
const openBoard = async (page: Page) => {
  await page.getByRole("link", { name: "Book fair tasks" }).click();
  await expect(page.getByLabel("Board title")).toBeVisible();
};

test("two people write in one document and see each other's cursor", async ({ browser }) => {
  const { first, second } = await twoPeople(browser);
  await text(first).getByText("A one-day neighbourhood").click();
  await first.keyboard.press("End");
  await text(second).getByText("Try this").click();
  await second.keyboard.press("End");
  await Promise.all([first.keyboard.type(" Written by the first."), second.keyboard.type(" Written by the second.")]);
  for (const page of [first, second]) {
    await expect(text(page)).toContainText("Written by the first.");
    await expect(text(page)).toContainText("Written by the second.");
  }
  await expect(first.locator(".caret-label", { hasText: "Nusrat Jahan" })).toBeVisible();
});

test("edits made offline merge after reconnecting", async ({ browser }) => {
  const { first, second } = await twoPeople(browser);
  await expect(text(second)).toContainText("Try this");
  await second.context().setOffline(true);
  await expect(second.getByText("You are offline.")).toBeVisible();
  await text(second).getByText("Try this").click();
  await second.keyboard.press("End");
  await second.keyboard.type(" from the train");
  await text(first).getByText("What we want").click();
  await first.keyboard.press("End");
  await first.keyboard.type(" this year");
  await expect(text(first)).not.toContainText("from the train");
  await second.context().setOffline(false);
  for (const page of [first, second]) {
    await expect(text(page)).toContainText("Try this from the train", { timeout: 20_000 });
    await expect(text(page)).toContainText("What we want this year");
  }
});

test("a dragged card moves for everyone and stays after a reload", async ({ browser }) => {
  const { first, second } = await twoPeople(browser);
  await openBoard(first);
  await openBoard(second);
  const card = first.getByRole("button", { name: /Print 200 handbills/ });
  const from = (await card.boundingBox())!;
  const to = (await first.getByRole("region", { name: "Done" }).boundingBox())!;
  await first.mouse.move(from.x + 40, from.y + 15);
  await first.mouse.down();
  await first.mouse.move(from.x + 80, from.y + 30, { steps: 4 });
  await first.mouse.move(to.x + 120, to.y + 130, { steps: 12 });
  await first.mouse.up();
  await expect(second.getByRole("region", { name: "Done" })).toContainText("Print 200 handbills");
  await second.reload();
  await expect(second.getByRole("region", { name: "Done" })).toContainText("Print 200 handbills");
});

test("a card can be moved with the keyboard", async ({ browser }) => {
  const { first, second } = await twoPeople(browser);
  await openBoard(first);
  await openBoard(second);
  await first.getByRole("button", { name: /Draw the stall map/ }).focus();
  await first.keyboard.press("Space");
  await first.waitForTimeout(300);
  await first.keyboard.press("ArrowRight");
  await first.waitForTimeout(300);
  await first.keyboard.press("Space");
  await expect(second.getByRole("region", { name: "Done" })).toContainText("Draw the stall map");
});

test("a mention reaches the other person, and a comment stays attached to its text", async ({ browser }) => {
  const { first, second } = await twoPeople(browser, "Can comment");
  await text(second).getByText("What we want").dblclick({ position: { x: 20, y: 15 } });
  await second.getByRole("button", { name: "Comment", exact: true }).first().click();
  const box = second.getByLabel("Add a comment");
  await box.fill("Is this final? @Gu");
  await box.press("End");
  await second.getByRole("option", { name: "Guest" }).click();
  await second.locator(".composer").getByRole("button", { name: "Comment" }).click();
  await expect(first.locator(".noted")).toHaveText("What");
  await text(first).getByText("What we want").click({ position: { x: 1, y: 15 } });
  await first.keyboard.press("Home");
  await first.keyboard.type("Things: ");
  // The new words have to arrive first, or this checks the page from before the edit.
  await expect(text(second)).toContainText("Things:");
  await expect(second.locator(".noted")).toHaveText("What");
  await first.getByRole("button", { name: "Notifications, 1 unread" }).click();
  await expect(first.getByText("mentioned you")).toBeVisible();
});

test("a viewer cannot edit until an owner changes the role", async ({ browser }) => {
  const { first, second } = await twoPeople(browser, "Can view");
  await expect(text(second)).toHaveAttribute("contenteditable", "false");
  await expect(second.getByRole("button", { name: "Add a page", exact: true })).toHaveCount(0);
  await first.getByRole("link", { name: "People and settings" }).click();
  await first.getByLabel("Role of Nusrat Jahan").selectOption("Editor");
  await expect(text(second)).toHaveAttribute("contenteditable", "true");
});

test("the start page demo merges two disconnected copies", async ({ page }) => {
  await page.goto("/");
  const rafi = page.getByLabel("Rafi's copy of the document");
  const nusrat = page.getByLabel("Nusrat's copy of the document");
  await expect(nusrat).toContainText("Friday dinner");
  await page.getByRole("button", { name: "Disconnect Nusrat" }).click();
  await rafi.getByText("Borhani", { exact: true }).click();
  await page.keyboard.press("End");
  await page.keyboard.type(" for ten");
  await nusrat.getByText("Something sweet", { exact: true }).click();
  await page.keyboard.press("End");
  await page.keyboard.type(" and fruit");
  await expect(nusrat).not.toContainText("for ten");
  await page.getByRole("button", { name: "Reconnect Nusrat" }).click();
  for (const copy of [rafi, nusrat]) {
    await expect(copy).toContainText("Borhani for ten");
    await expect(copy).toContainText("Something sweet and fruit");
  }
});
