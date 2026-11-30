import type { ChatStreamEvent } from "@mnemo/core";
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

for (const reducedMotion of ["reduce", "no-preference"] as const) {
  test(`agent progress follows real tool events (${reducedMotion})`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion });
    const api = await mockApi(page);
    await page.goto("/");
    const connection = await api.socket;
    const input = page.getByRole("textbox", { name: /Ask/ });
    await input.fill("Make cards from my notes");
    await input.press("Enter");
    await expect.poll(() => api.sent.length).toBe(1);

    const socket = connection();
    const turn = { workspaceId: "ws1", sessionId: "s1", turnId: "t1" };
    const emit = (event: ChatStreamEvent) =>
      socket.send(JSON.stringify({ kind: "chat.event", ...turn, event }));
    socket.send(JSON.stringify({ kind: "chat.turn", ...turn, status: "running" }));
    const progress = page.getByTestId("agent-progress");
    await expect(progress).toHaveText("Working…");

    emit({
      type: "tool_call",
      id: "read",
      name: "get_source",
      input: { sourceId: "notes", chunk: 2 },
    });
    await expect(progress).toHaveText("Reading source section 3…");
    const read = page.getByTestId("tool-chip").filter({ hasText: "get_source" });
    await expect(read).toHaveAttribute("data-state", "pending");
    await expect(read.getByTestId("tool-shimmer")).toHaveCount(reducedMotion === "reduce" ? 0 : 1);

    emit({ type: "tool_result", id: "read", ok: true, summary: "Read" });
    await expect(read).toHaveAttribute("data-state", "complete");
    await expect(read.getByTestId("tool-shimmer")).toHaveCount(0);
    expect(await progress.textContent()).not.toContain("Reading");

    emit({ type: "tool_call", id: "create", name: "create_deck", input: { cards: [] } });
    await expect(progress).toHaveText("Building flashcards…");
    emit({ type: "tool_result", id: "create", ok: false, summary: "No cards supplied" });
    await expect(page.getByTestId("tool-chip").filter({ hasText: "create_deck" })).toHaveAttribute(
      "data-state",
      "failed",
    );
    emit({ type: "text", delta: "I need more details." });
    await expect(progress).toHaveText("Writing the reply…");
    socket.send(JSON.stringify({ kind: "chat.turn", ...turn, status: "idle" }));
    await expect(progress).toHaveCount(0);
  });
}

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

test("slash actions filter by keyboard and keep a draft until Send", async ({ page }) => {
  const api = await mockApi(page);
  await page.goto("/");
  await api.socket;
  const box = page.getByRole("textbox", { name: /Ask/ });
  const search = page.getByRole("combobox", { name: "Search chat actions…" });

  await box.press("/");
  await expect(search).toBeFocused();
  await search.fill("diagram");
  await expect(page.getByText("No matching actions.")).toBeVisible();
  await search.press("Escape");
  await expect(search).toBeHidden();
  await expect(box).toBeFocused();
  await expect(box).toHaveValue("/");

  await box.fill("");
  await box.press("/");
  await search.fill("mind");
  await search.press("ArrowDown");
  await search.press("Enter");
  await expect(box).toHaveValue("");
  await page.getByRole("button", { name: "Remove action: Mind map" }).click();
  await expect(box).toBeFocused();

  await box.fill("the Krebs cycle");
  await page.getByRole("button", { name: "Chat actions" }).click();
  await search.fill("quiz");
  await search.press("Enter");
  await expect(box).toBeFocused();
  await expect(box).toHaveValue("the Krebs cycle");
  await expect(page.getByRole("button", { name: "Remove action: Quiz" })).toBeVisible();
  expect(api.sent).toHaveLength(0);

  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect
    .poll(() => api.sent[0])
    .toEqual({ text: "the Krebs cycle", action: { name: "make-quiz" } });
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
