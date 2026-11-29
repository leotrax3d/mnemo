import { expect, test, type Page } from "@playwright/test";
import { mockApi, streamDeckTurn } from "./mock-api";

const file = {
  name: "study.mnemo",
  mimeType: "application/vnd.mnemo+zip",
  buffer: Buffer.from("fixture archives bytes"),
};
const archiveDigest = "a".repeat(64);
const revision = "b".repeat(64);
const prefix = "/api/subjects/ws1";

async function subjectMock(page: Page) {
  await mockApi(page);
  const date = "2026-11-27T09:00:00.000Z";
  await page.route("**/api/subject-structure", (route) =>
    route.fulfill({
      json: {
        schemaVersion: 1,
        groups: [
          { id: "g1", kind: "group", name: "Science", children: [{ id: "ws1", kind: "subject" }] },
        ],
      },
    }),
  );
  await page.route("**/api/subjects", (route) =>
    route.fulfill({
      json: [
        {
          id: "ws1",
          name: "Biology",
          slug: "biology",
          groupId: "g1",
          color: "green",
          icon: "book-open",
          createdAt: date,
        },
      ],
    }),
  );
}

async function openSubjectAction(page: Page, label: string, phone: boolean) {
  if (phone && !(await page.getByRole("button", { name: "Actions for Biology" }).isVisible()))
    await page.getByRole("button", { name: "Library", exact: true }).click();
  await page.getByRole("button", { name: "Actions for Biology" }).click();
  await page.getByRole("menuitem", { name: label }).click();
}

test("subject archives download privately unless source inclusion is selected", async ({
  page,
}, info) => {
  await subjectMock(page);
  const requests: { method: string; payload: unknown }[] = [];
  await page.route(`**${prefix}/archive.mnemo`, (route) => {
    requests.push({ method: route.request().method(), payload: route.request().postDataJSON() });
    return route.fulfill({ contentType: "application/vnd.mnemo+zip", body: file.buffer });
  });
  await page.goto("/");
  const phone = info.project.name === "phone";
  await openSubjectAction(page, "Export subject archive", phone);
  const dialog = page.getByRole("dialog", { name: "Export Biology" });
  await expect(dialog.getByRole("checkbox")).not.toBeChecked();
  const first = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Download .mnemo" }).click();
  expect((await first).suggestedFilename()).toBe("Biology.mnemo");
  expect(requests[0]).toMatchObject({ method: "GET", payload: null });

  await openSubjectAction(page, "Export subject archive", phone);
  await dialog.getByRole("checkbox").check();
  const second = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Download .mnemo" }).click();
  await second;
  expect(requests[1]).toMatchObject({ method: "POST", payload: { includeSourceMaterial: true } });
});

test("archive preview requires choices and posts the exact uploaded bytes", async ({
  page,
}, info) => {
  await subjectMock(page);
  let includeSources = true;
  let received: { header: unknown; bytes: Buffer } | undefined;
  await page.route(`**${prefix}/archive/preview`, (route) => {
    expect(route.request().headers()["content-type"]).toBe("application/vnd.mnemo+zip");
    expect(route.request().postDataBuffer()).toEqual(file.buffer);
    return route.fulfill({
      json: {
        archiveDigest,
        canApply: !includeSources,
        manifest: {
          title: "Practice",
          sourceMaterialIncluded: includeSources,
          omittedAssets: [],
          citations: [],
        },
        objects: [
          { id: "incoming", title: "Incoming deck", type: "deck", status: "new", revision: null },
          {
            id: "duplicate",
            title: "Keep both",
            type: "deck",
            status: "conflict",
            revision,
            existing: { id: "duplicate", type: "sheet", title: "My notes" },
          },
        ],
      },
    });
  });
  await page.route(`**${prefix}/archive/import`, (route) => {
    const bytes = route.request().postDataBuffer();
    if (!bytes) throw new Error("Missing archive envelope");
    expect(route.request().headers()["content-type"]).toBe("application/vnd.mnemo-import");
    const offset = bytes.readUInt32BE(0) + 4;
    received = {
      header: JSON.parse(bytes.toString("utf8", 4, offset)),
      bytes: bytes.subarray(offset),
    };
    return route.fulfill({
      json: {
        objects: [
          { sourceId: "incoming", id: "incoming", status: "created" },
          { sourceId: "duplicate", id: "imp-123", status: "duplicated" },
        ],
      },
    });
  });

  await page.goto("/");
  await openSubjectAction(page, "Import archive", info.project.name === "phone");
  const dialog = page.getByRole("dialog", { name: "Import into Biology" });
  await dialog.getByLabel("Choose archive").setInputFiles(file);
  await expect(dialog.getByRole("alert")).toContainText("includes source files or images");
  const apply = dialog.getByRole("button", { name: "Import", exact: true });
  await expect(apply).toBeDisabled();

  includeSources = false;
  await dialog.getByLabel("Choose archive").setInputFiles([]);
  await dialog.getByLabel("Choose archive").setInputFiles(file);
  const actions = dialog.getByRole("radiogroup", { name: "Conflict action for Keep both" });
  await expect(actions).toBeVisible();
  await expect(actions.getByRole("radio", { name: "Replace" })).toHaveCount(0);
  await expect(apply).toBeDisabled();
  await actions.getByRole("radio", { name: "Duplicate" }).check();
  await apply.click();
  await expect(dialog.getByRole("status")).toContainText("Objects added or updated: 2");
  expect(received).toEqual({
    header: {
      archiveDigest,
      choices: [
        { id: "incoming", revision: null },
        { id: "duplicate", revision, action: "duplicate" },
      ],
    },
    bytes: file.buffer,
  });
});

test("the selected learning object has an archive entry in its own export menu", async ({
  page,
}) => {
  const api = await mockApi(page);
  await page.goto("/");
  const socket = await api.socket;
  await page.getByRole("textbox", { name: /Ask/ }).fill("Make cards");
  await page.getByRole("textbox", { name: /Ask/ }).press("Enter");
  await expect.poll(() => api.sent.length).toBe(1);
  api.addDeck();
  streamDeckTurn(socket);
  await page.getByRole("button", { name: "Open Photosynthesis" }).click();
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await page.getByRole("menuitem", { name: "Mnemo archive (.mnemo)" }).click();
  await expect(page.getByRole("dialog", { name: "Export Photosynthesis" })).toBeVisible();
});
