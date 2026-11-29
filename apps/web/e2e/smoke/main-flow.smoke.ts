import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

const here = path.dirname(fileURLToPath(import.meta.url));

/**
 * The main flow on a real server: create a subject, drop a PDF (real extraction and chunking),
 * ask for flashcards and a mind map (fake Ollama → real tool loop → real MCP tools → files),
 * review the new deck and see the review in Stats.
 */
test("subject → PDF → deck + mind map → review → stats", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");

  // 0. A fresh data folder opens the setup wizard; skip it (it stays closed afterwards).
  const wizard = page.getByRole("dialog", { name: "Set up Mnemo" });
  await expect(wizard).toBeVisible();
  await wizard.getByRole("button", { name: "Skip setup" }).click();
  await expect(wizard).toHaveCount(0);

  // 1. Subject.
  await page.getByRole("button", { name: "New subject" }).first().click();
  const dialog = page.getByRole("dialog", { name: "New subject" });
  await dialog.getByLabel("Group name").fill("Sciences");
  await dialog.getByLabel("Subject name").fill("Cell biology");
  await dialog.getByRole("button", { name: "Create subject" }).click();
  await expect(dialog).toHaveCount(0);

  // 2. PDF → extracted, chunked source.
  await page.getByTestId("file-input").setInputFiles(path.join(here, "cell-biology.pdf"));
  const tray = page.getByRole("list", { name: "Attached files" });
  await expect(tray).toContainText(/PDF · 2 pages · \d+ chunks?/, { timeout: 30_000 });

  // 3. Flashcards from the source, then a mind map.
  await page.getByRole("button", { name: "Flashcards" }).click();
  const openDeck = page.getByRole("button", { name: "Open Cell biology" }).last();
  await expect(openDeck).toBeVisible({ timeout: 30_000 });
  await page.getByRole("textbox", { name: /Ask/ }).fill("Now make a mind map of the cell");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByRole("button", { name: "Open The cell" }).last()).toBeVisible({
    timeout: 30_000,
  });
  await page.getByRole("button", { name: "Open The cell" }).last().click();
  await expect(page.getByText("Mitochondria").first()).toBeVisible();
  await page.screenshot({ path: info.outputPath("smoke-mindmap.png") });

  // 4. Review the deck (3 new cards).
  await openDeck.click();
  await page.getByRole("button", { name: "Study 3 due" }).click();
  const review = page.getByTestId("review-desktop");
  for (let i = 0; i < 3; i++) {
    await expect(review.getByRole("article", { name: "Card" })).toBeVisible();
    await page.keyboard.press("Space");
    await expect(review.getByTestId("review-answer")).toBeVisible();
    await page.keyboard.press("3");
  }

  // 5. Stats.
  await page.getByRole("button", { name: "Stats", exact: true }).click();
  const stats = page.getByTestId("stats-page");
  await expect(stats.locator("div", { hasText: /^Reviewed3$/ }).first()).toBeVisible();
  await page.screenshot({ path: info.outputPath("smoke-stats.png") });
  expect(errors).toEqual([]);
});
