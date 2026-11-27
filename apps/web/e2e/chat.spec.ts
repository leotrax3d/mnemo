import { expect, test } from "@playwright/test";
import { mockApi, streamDeckTurn } from "./mock-api";

test("sending a message streams the reply and the deck chip opens it in the canvas", async ({
  page,
}, testInfo) => {
  const api = await mockApi(page);
  await page.goto("/");
  const socket = await api.socket;

  await expect(page.getByRole("button", { name: /Agent and model: Claude Code/ })).toBeVisible();
  const box = page.getByRole("textbox", { name: /Ask/ });
  await box.fill("make 5 flashcards about photosynthesis");
  await box.press("Enter");
  await expect.poll(() => api.sent.length).toBe(1);
  expect(api.sent[0]).toEqual({ text: "make 5 flashcards about photosynthesis" });
  await expect(page.getByText("make 5 flashcards about photosynthesis").first()).toBeVisible();

  api.addDeck();
  streamDeckTurn(socket);
  await expect(page.getByText("Making your cards.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Stop" })).toBeVisible();
  const chip = page.getByRole("button", { name: "Open Photosynthesis" });
  await expect(chip).toBeVisible();
  await expect(chip).toContainText("Deck · 1 card");
  await page.screenshot({
    path: testInfo.outputPath(`chat-streaming-${testInfo.project.name}.png`),
  });

  await chip.click();
  if (testInfo.project.name === "phone") {
    await expect(page.getByRole("button", { name: "Back" })).toBeVisible();
  }
  await expect(page.getByRole("tab", { name: "Photosynthesis" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(page.getByText("Which pigment absorbs light?")).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath(`canvas-${testInfo.project.name}.png`) });
});

test("chips send an MCP prompt action", async ({ page }) => {
  const api = await mockApi(page);
  await page.goto("/");
  await api.socket;
  await page.getByRole("textbox", { name: /Ask/ }).fill("the Krebs cycle");
  await page.getByRole("button", { name: "Flashcards" }).click();
  await expect
    .poll(() => api.sent[0])
    .toEqual({ text: "the Krebs cycle", action: { name: "make-flashcards" } });
});

test("settings show provider status and setup hints", async ({ page }, testInfo) => {
  await mockApi(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Settings" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Settings" });
  await expect(dialog.getByRole("article", { name: "Claude Code" })).toContainText("Ready");
  const ollama = dialog.getByRole("article", { name: "Ollama" });
  await expect(ollama).toContainText("Not set up");
  await expect(ollama.locator("code", { hasText: "ollama serve" })).toBeVisible();
  await expect(ollama.getByLabel("Ollama address")).toHaveValue("http://127.0.0.1:11434");
  await page.screenshot({ path: testInfo.outputPath(`settings-${testInfo.project.name}.png`) });
});
