import { expect, test, type Page } from "@playwright/test";
import { mockApi } from "./mock-api";

const plugin = "timeline";
const objectId = "7d52d352-fda3-4143-9d73-d7fa4c49ee04";
const archiveDigest = "c".repeat(64);
const revision = "d".repeat(64);
const file = {
  name: "timeline.mnemo",
  mimeType: "application/vnd.mnemo+zip",
  buffer: Buffer.from("plugin archive bytes"),
};
const objectBase = `/api/workspaces/ws1/plugins/${plugin}/objects`;
const archiveBase = "/api/subjects/ws1/plugin-archive";

async function pluginMock(page: Page) {
  await mockApi(page);
  await page.route("**/api/plugins", (route) =>
    route.fulfill({
      json: [
        {
          directory: plugin,
          fingerprint: "f1",
          status: "active",
          manifest: { name: plugin, version: "1.0.0", mnemoApi: "1.0.0", permissions: [] },
        },
      ],
    }),
  );
  await page.route(`**${objectBase}`, (route) =>
    route.fulfill({ json: [{ id: objectId, title: "Roman history" }] }),
  );
  await page.route(`**${objectBase}/${objectId}/render`, (route) =>
    route.fulfill({
      json: { title: "Roman history", state: null, tree: { type: "text", text: "Rome" } },
    }),
  );
  await page.route(`**/api/plugins/${plugin}/renderer.mjs*`, (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: "export function createRenderer(React) { return () => React.createElement('p', null, 'Rendered plugin view'); }",
    }),
  );
}

async function openPluginObjects(page: Page, phone: boolean, url = "/") {
  await page.goto(url);
  await page.getByRole("button", { name: phone ? "Library" : "Open canvas", exact: true }).click();
  await page.getByRole("button", { name: "Plugin objects" }).click();
  return page.getByRole("dialog", { name: "Plugin objects" });
}

test("plugin object export requires explicit consent", async ({ page }, info) => {
  await pluginMock(page);
  const requests: unknown[] = [];
  await page.route(
    `**/api/subjects/ws1/plugins/${plugin}/objects/${objectId}/archive.mnemo`,
    (route) => {
      requests.push({ method: route.request().method(), body: route.request().postDataJSON() });
      return route.fulfill({ contentType: "application/vnd.mnemo+zip", body: file.buffer });
    },
  );
  const library = await openPluginObjects(page, info.project.name === "phone");
  await library.getByRole("button", { name: "Roman history" }).click();
  await expect(library.getByText("Rendered plugin view")).toBeVisible();
  await library.getByRole("button", { name: "Mnemo archive (.mnemo)" }).click();
  const dialog = page.getByRole("dialog", { name: "Export Roman history" });
  const download = dialog.getByRole("button", { name: "Download .mnemo" });
  await expect(dialog.getByRole("checkbox")).not.toBeChecked();
  await expect(download).toBeDisabled();
  await dialog.getByRole("checkbox").check();
  const started = page.waitForEvent("download");
  await download.click();
  expect((await started).suggestedFilename()).toBe("Roman history.mnemo");
  expect(requests).toEqual([{ method: "POST", body: { includeSourceMaterial: true } }]);
});

test("plugin import is consent gated, previews and resolves conflicts", async ({ page }, info) => {
  await pluginMock(page);
  let received: unknown;
  await page.route(`**${archiveBase}/preview*`, (route) => {
    expect(new URL(route.request().url()).searchParams.get("includeSourceMaterial")).toBe("true");
    expect(route.request().postDataBuffer()).toEqual(file.buffer);
    return route.fulfill({
      json: {
        archiveDigest,
        objects: [
          {
            id: objectId,
            title: "Roman history",
            type: plugin,
            version: "1.0.0",
            status: "conflict",
            revision,
            existing: { id: objectId, title: "My Rome notes", type: plugin },
          },
        ],
      },
    });
  });
  await page.route(`**${archiveBase}/import`, (route) => {
    const bytes = route.request().postDataBuffer();
    if (!bytes) throw new Error("Missing archive envelope");
    const offset = bytes.readUInt32BE(0) + 4;
    received = JSON.parse(bytes.toString("utf8", 4, offset));
    expect(bytes.subarray(offset)).toEqual(file.buffer);
    return route.fulfill({
      json: { objects: [{ sourceId: objectId, id: "copy", status: "duplicated" }] },
    });
  });
  const library = await openPluginObjects(page, info.project.name === "phone");
  await library.getByRole("button", { name: "Import plugin object" }).click();
  const dialog = page.getByRole("dialog", { name: `Import into ${plugin}` });
  const picker = dialog.getByLabel("Choose archive");
  await expect(picker).toBeDisabled();
  await dialog.getByRole("checkbox").check();
  await picker.setInputFiles(file);
  await expect(dialog.getByText("Already in this subject: My Rome notes")).toBeVisible();
  const actions = dialog.getByRole("radiogroup", { name: "Conflict action for Roman history" });
  await expect(actions.getByRole("radio", { name: "Replace" })).toHaveCount(0);
  const apply = dialog.getByRole("button", { name: "Import", exact: true });
  await expect(apply).toBeDisabled();
  await actions.getByRole("radio", { name: "Skip" }).check();
  await actions.getByRole("radio", { name: "Duplicate" }).check();
  await apply.click();
  await expect(dialog.getByRole("status")).toContainText("Objects added or updated: 1");
  expect(received).toEqual({
    archiveDigest,
    includeSourceMaterial: true,
    choices: [{ id: objectId, revision, action: "duplicate" }],
  });
});

test("plugin import shows why a missing or incompatible plugin blocks it", async ({
  page,
}, info) => {
  await pluginMock(page);
  let importCalls = 0;
  const errors = [
    "Plugin timeline version 2.0.0 is unavailable. Install and enable it to use this archive.",
    "Plugin archive requires timeline version 2.0.0",
  ];
  let next = 0;
  await page.route(`**${archiveBase}/preview*`, (route) => {
    const error = errors[next++] ?? "unexpected";
    return route.fulfill({ status: next === 1 ? 404 : 400, json: { error } });
  });
  await page.route(`**${archiveBase}/import`, (route) => {
    importCalls++;
    return route.abort();
  });
  const library = await openPluginObjects(page, info.project.name === "phone");
  await library.getByRole("button", { name: "Import plugin object" }).click();
  const dialog = page.getByRole("dialog", { name: `Import into ${plugin}` });
  await dialog.getByRole("checkbox").check();
  await dialog.getByLabel("Choose archive").setInputFiles(file);
  await expect(dialog.getByRole("alert")).toHaveText(errors[0] ?? "");
  await expect(dialog.getByRole("button", { name: "Import", exact: true })).toBeDisabled();
  await dialog.getByLabel("Choose archive").setInputFiles([]);
  await dialog.getByLabel("Choose archive").setInputFiles(file);
  await expect(dialog.getByRole("alert")).toHaveText(errors[1] ?? "");
  await expect(dialog.getByRole("button", { name: "Import", exact: true })).toBeDisabled();
  expect(importCalls).toBe(0);
});

test("plugin share links need consent over authenticated HTTPS and can be revoked", async ({
  page,
  baseURL,
}, info) => {
  const origin = "https://mnemo.test";
  const url = `${origin}/share#${"a".repeat(43)}`;
  if (!baseURL) throw new Error("Missing Vite test URL");
  // Serve Vite's assets at a synthetic HTTPS origin.
  await page.route(`${origin}/**`, async (route) => {
    const response = await route.fetch({ url: route.request().url().replace(origin, baseURL) });
    return route.fulfill({ response });
  });
  await pluginMock(page);
  await page.route("**/api/auth/status", (route) =>
    route.fulfill({ json: { remote: true, local: false, authenticated: true, csrf: "csrf-1" } }),
  );
  const path = `**/api/subjects/ws1/plugins/${plugin}/objects/${objectId}/share-links`;
  const bodies: unknown[] = [];
  await page.route(path, (route) => {
    expect(route.request().headers()["x-mnemo-csrf"]).toBe("csrf-1");
    bodies.push(route.request().postDataJSON());
    return route.fulfill({
      status: 201,
      json: { id: "link1", url, expiresAt: new Date(Date.now() + 3_600_000).toISOString() },
    });
  });
  let revoked = false;
  await page.route(`${path}/link1`, (route) => {
    expect(route.request().method()).toBe("DELETE");
    revoked = true;
    return route.fulfill({ status: 204 });
  });

  const library = await openPluginObjects(page, info.project.name === "phone", origin);
  await library.getByRole("button", { name: "Roman history" }).click();
  await library.getByRole("button", { name: "Share link" }).click();
  const dialog = page.getByRole("dialog", { name: "Share link" });
  const create = dialog.getByRole("button", { name: "Create link" });
  await expect(create).toBeDisabled();
  await dialog.getByRole("checkbox").check();
  await create.click();
  await expect(dialog.getByRole("textbox", { name: "Share URL" })).toHaveValue(url);
  expect(bodies).toEqual([{ expiresInMinutes: 60, includeSourceMaterial: true }]);
  await dialog.getByRole("button", { name: "Revoke link" }).click();
  await expect(dialog.getByRole("status")).toHaveText("Link revoked.");
  expect(revoked).toBe(true);
});

test("plugin share links are hidden without remote HTTPS", async ({ page }, info) => {
  await pluginMock(page);
  const library = await openPluginObjects(page, info.project.name === "phone");
  await library.getByRole("button", { name: "Roman history" }).click();
  await expect(library.getByText("Rendered plugin view")).toBeVisible();
  await expect(library.getByRole("button", { name: "Share link" })).toHaveCount(0);
});
