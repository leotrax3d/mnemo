import { expect, test } from "@playwright/test";
import type { RemovalProposal } from "../src/lib/item-removal-proposals";
import { mockApi, REVIEW_DECK } from "./mock-api";

test("reviewing proposals requires confirmation and protects against stale removal", async ({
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
  const base = "**/api/subjects/ws1/objects/deck1";
  const baseRevision = "a".repeat(64);
  let revision = baseRevision;
  let reads = 0;
  let proposals: RemovalProposal[] = [
    { id: "first", baseRevision, itemCount: 1, ids: ["card1"] },
    { id: "second", baseRevision, itemCount: 2, ids: ["card2", "card3"] },
  ];
  const writes: unknown[] = [];
  await page.route(base + "/history", (route) =>
    route.fulfill({ json: { revision, exists: true, operations: [] } }),
  );
  await page.route(base + "/proposals", (route) => {
    reads++;
    return route.fulfill({ json: proposals });
  });
  await page.route(base + "/proposals/*", (route) => {
    const id = new URL(route.request().url()).pathname.split("/").at(-1);
    const body = route.request().postDataJSON() as { decision: "accept" | "reject" };
    writes.push({ id, ...body });
    proposals = proposals.filter((proposal) => proposal.id !== id);
    if (body.decision === "accept") revision = "b".repeat(64);
    return route.fulfill({
      json: { status: body.decision === "accept" ? "accepted" : "rejected" },
    });
  });
  await page.goto("/");
  if (isMobile) {
    await page.getByRole("button", { name: "Library" }).click();
    await page.getByRole("button", { name: /Photosynthesis/ }).click();
  }
  const history = page.getByRole("button", { name: "Object history", exact: true });
  await expect(history).toBeVisible();
  expect(reads).toBe(0);
  await history.click();
  const dialog = page.getByRole("dialog", { name: "Object history" });
  await expect(dialog.getByText("card1", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Accept", exact: true }).first().click();
  expect(writes).toEqual([]);
  await dialog.getByRole("button", { name: "Confirm removal" }).click();
  await expect(dialog.getByText("The object changed after this proposal.")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Accept", exact: true })).toBeDisabled();
  await dialog.getByRole("button", { name: "Reject", exact: true }).click();
  expect(writes).toHaveLength(1);
  await dialog.getByRole("button", { name: "Confirm rejection" }).click();
  await expect(dialog.getByText("No pending changes.")).toBeVisible();
  expect(writes).toEqual([
    { id: "first", decision: "accept", expectedRevision: baseRevision },
    { id: "second", decision: "reject", expectedRevision: baseRevision },
  ]);
});

test("reviewing an update diff and accepting only the picked items", async ({ page, isMobile }) => {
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
  const base = "**/api/subjects/ws1/objects/deck1";
  const baseRevision = "a".repeat(64);
  let proposals: RemovalProposal[] = [
    {
      id: "update",
      kind: "update-items",
      baseRevision,
      itemCount: 2,
      ids: ["card1", "card2"],
      diff: [
        { id: "card1", before: { back: "My answer" }, after: { back: "Agent answer" } },
        { id: "card2", before: { front: "Old front" }, after: { front: "New front" } },
      ],
    },
  ];
  const writes: unknown[] = [];
  await page.route(base + "/history", (route) =>
    route.fulfill({ json: { revision: baseRevision, exists: true, operations: [] } }),
  );
  await page.route(base + "/proposals", (route) => route.fulfill({ json: proposals }));
  await page.route(base + "/proposals/*", (route) => {
    const id = new URL(route.request().url()).pathname.split("/").at(-1);
    writes.push({ id, ...(route.request().postDataJSON() as object) });
    proposals = [];
    return route.fulfill({ json: { status: "accepted", operationId: id } });
  });
  await page.goto("/");
  if (isMobile) {
    await page.getByRole("button", { name: "Library" }).click();
    await page.getByRole("button", { name: /Photosynthesis/ }).click();
  }
  await page.getByRole("button", { name: "Object history", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Object history" });
  await expect(dialog.getByText("Change 2 items")).toBeVisible();
  await expect(dialog.getByText("My answer")).toBeVisible();
  await expect(dialog.getByText("Agent answer")).toBeVisible();
  await expect(dialog.getByText("2 of 2 selected")).toBeVisible();

  const second = dialog.getByRole("checkbox", { name: "Include card2" });
  await second.click();
  await expect(second).not.toBeChecked();
  await expect(dialog.getByText("1 of 2 selected")).toBeVisible();
  await dialog.getByRole("button", { name: "Accept", exact: true }).click();
  await expect(dialog.getByText("Apply only the 1 selected changes?")).toBeVisible();
  expect(writes).toEqual([]);
  await dialog.getByRole("button", { name: "Confirm changes" }).click();
  await expect(dialog.getByText("No pending changes.")).toBeVisible();
  expect(writes).toEqual([
    { id: "update", decision: "accept", expectedRevision: baseRevision, itemIds: ["card1"] },
  ]);
});
