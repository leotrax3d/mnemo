import { expect, test } from "@playwright/test";

/** Manual check against a real server: LIVE=1 MNEMO_PORT=<port>. Skipped otherwise. */
test("live: review a deck card and rename a mind-map node", async ({ page, request }, info) => {
  test.skip(!process.env.LIVE || info.project.name !== "desktop");
  const ws = ((await (await request.get("/api/workspaces")).json()) as { id: string }[])[0];
  if (!ws) throw new Error("no workspace");
  const objects = (await (await request.get(`/api/workspaces/${ws.id}/objects`)).json()) as {
    id: string;
    type: string;
  }[];
  const deck = objects.find((o) => o.type === "deck");
  const map = objects.find((o) => o.type === "mindmap");
  if (!deck || !map) throw new Error("demo objects missing");
  await page.addInitScript(
    ([w, d, m]) =>
      localStorage.setItem(
        "mnemo-ui",
        JSON.stringify({
          state: { activeWorkspaceId: w, tabs: { [w as string]: { ids: [d, m], active: d } } },
          version: 0,
        }),
      ),
    [ws.id, deck.id, map.id],
  );
  const srs = async () =>
    JSON.stringify(
      await (await request.get(`/api/workspaces/${ws.id}/objects/${deck.id}/srs`)).json(),
    );
  const before = await srs();
  await page.goto("/");
  await page.getByRole("button", { name: /^Study \d+ due$/ }).click();
  await expect(page.getByRole("article", { name: "Card" })).toBeVisible();
  await page.keyboard.press("Space");
  await page.keyboard.press("3");
  await expect.poll(srs).not.toBe(before);
  await page.keyboard.press("Escape");
  await expect(
    page
      .getByText("Tomorrow")
      .or(page.getByText(/^In \d+ days$/))
      .first(),
  ).toBeVisible();

  await page.getByRole("tab").nth(1).click();
  const node = page.getByTestId("mm-node").nth(1);
  await node.click();
  await page.getByRole("button", { name: "Edit" }).click();
  await page.getByLabel("Node label").fill("Renamed live");
  await page.getByLabel("Node label").press("Enter");
  await expect
    .poll(async () =>
      JSON.stringify(
        await (await request.get(`/api/workspaces/${ws.id}/objects/${map.id}`)).json(),
      ),
    )
    .toContain("Renamed live");
  await page.screenshot({ path: info.outputPath("live-mindmap.png") });
});
