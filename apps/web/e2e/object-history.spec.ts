import { expect, test } from "@playwright/test";
import type { HistoryEntry, ObjectHistory } from "../src/lib/object-history";
import { mockApi, REVIEW_DECK } from "./mock-api";

const mod = process.platform === "darwin" ? "Meta" : "Control";

test("object history loads on demand, refreshes a conflict, and supports exact undo/redo", async ({
  page,
  isMobile,
}) => {
  await mockApi(page, { deck: REVIEW_DECK });
  await page.addInitScript(() =>
    localStorage.setItem(
      "mnemo-ui",
      JSON.stringify({
        state: { activeWorkspaceId: "ws1", tabs: { ws1: { ids: ["deck1"], active: "deck1" } } },
        version: 0,
      }),
    ),
  );
  const previous = "a".repeat(64);
  const current = "b".repeat(64);
  const edit: HistoryEntry = {
    id: "edit",
    groupId: "edit",
    ts: "2026-11-29T00:00:00Z",
    author: "user",
    beforeRevision: previous,
    afterRevision: current,
  };
  const data: ObjectHistory = { exists: true, revision: current, operations: [edit] };
  let reads = 0;
  let conflict = true;
  const requests: { target: string; revision: string; action: string }[] = [];
  await page.route("**/api/subjects/ws1/objects/deck1/*", async (route) => {
    const action = new URL(route.request().url()).pathname.split("/").at(-1);
    if (action === "proposals") return route.fulfill({ json: [] });
    if (action === "history") {
      reads++;
      return route.fulfill({ json: data });
    }
    if (action !== "undo" && action !== "redo") return route.fallback();
    const body = route.request().postDataJSON() as {
      operationId: string;
      expectedRevision: string;
    };
    requests.push({ target: body.operationId, revision: body.expectedRevision, action });
    if (conflict) {
      conflict = false;
      return route.fulfill({
        status: 409,
        json: { error: "The object revision changed. Reload its history before retrying." },
      });
    }
    const after = action === "undo" ? previous : current;
    data.operations.unshift({
      ...edit,
      id: action,
      beforeRevision: data.revision,
      afterRevision: after,
      replay: { action, operationId: edit.id },
    });
    data.revision = after;
    return route.fulfill({
      json: { revision: after, operationId: action + requests.length, exists: true },
    });
  });
  await page.goto("/");
  if (isMobile) {
    await page.getByRole("button", { name: "Library" }).click();
    await page.getByRole("button", { name: /Photosynthesis/ }).click();
  }
  const button = page.getByRole("button", { name: "Object history", exact: true });
  await expect(button).toBeVisible();
  expect(reads).toBe(0);
  await button.click();
  const dialog = page.getByRole("dialog", { name: "Object history" });
  const undo = dialog.getByRole("button", { name: /^Undo/ });
  const redo = dialog.getByRole("button", { name: /^Redo/ });
  await expect(undo).toBeEnabled();
  await expect(redo).toBeDisabled();
  await undo.click();
  await expect(dialog.getByRole("alert")).toContainText("The object revision changed");
  expect(reads).toBeGreaterThan(1);
  await undo.click();
  await expect(dialog).toContainText("Undid a change");
  await expect(redo).toBeEnabled();

  if (isMobile) {
    await redo.click();
    await expect(dialog).toContainText("Redid a change");
  } else {
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await page.keyboard.press(mod + "+Shift+z");
    await expect(page.getByText("Object change redone.")).toBeVisible();
    const composer = page.locator("[data-composer-input]");
    await composer.fill("Working draft");
    await page.keyboard.press(mod + "+z");
  }

  expect(requests).toEqual([
    { target: edit.id, revision: current, action: "undo" },
    { target: edit.id, revision: current, action: "undo" },
    { target: edit.id, revision: previous, action: "redo" },
  ]);
});
