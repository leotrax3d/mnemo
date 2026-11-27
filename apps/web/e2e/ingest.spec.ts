import { expect, test, type Page } from "@playwright/test";
import { ingestJob, mockApi } from "./mock-api";

const SOURCE = {
  id: "src1",
  title: "Cell Biology",
  kind: "pdf",
  chunks: 14,
  chars: 40000,
  pages: 20,
};

function job(id: string, name: string, kind: string, patch: Record<string, unknown>) {
  return JSON.stringify({
    kind: "ingest.job",
    workspaceId: "ws1",
    job: ingestJob(id, name, kind, patch),
  });
}

async function noHorizontalOverflow(page: Page) {
  // A string expression: the e2e tsconfig has no DOM lib.
  const overflow = await page.evaluate<number>(
    "document.documentElement.scrollWidth - document.documentElement.clientWidth",
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

test("a dropped PDF shows progress, then goes out as a source with the Flashcards chip", async ({
  page,
}, testInfo) => {
  const api = await mockApi(page);
  await page.goto("/");
  const socket = await api.socket;
  await expect(page.getByRole("button", { name: /Agent and model: Claude Code/ })).toBeVisible();

  await page.getByTestId("file-input").setInputFiles({
    name: "Cell Biology.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.4 fake"),
  });
  await expect
    .poll(() => api.uploads[0])
    .toEqual({
      name: "Cell Biology.pdf",
      bytes: 13,
      contentType: "application/octet-stream",
    });
  const tray = page.getByRole("list", { name: "Attached files" });
  await expect(tray).toContainText("Cell Biology.pdf");
  await expect(tray).toContainText("Waiting…");

  socket().send(
    job("job1", "Cell Biology.pdf", "pdf", {
      status: "running",
      stage: "Reading page 7 of 20",
      progress: { done: 6, total: 20 },
    }),
  );
  await expect(tray).toContainText("Reading page 7 of 20");
  await expect(tray.getByRole("progressbar")).toBeVisible();
  // Sending waits for the file.
  await expect(page.getByRole("button", { name: "Flashcards" })).toBeDisabled();
  await page.screenshot({
    path: testInfo.outputPath(`ingest-running-${testInfo.project.name}.png`),
  });
  await noHorizontalOverflow(page);

  socket().send(
    job("job1", "Cell Biology.pdf", "pdf", { status: "done", stage: "Done", sources: [SOURCE] }),
  );
  await expect(tray).toContainText("Cell Biology");
  await expect(tray).toContainText("PDF · 20 pages · 14 chunks");
  await expect(tray.getByRole("progressbar")).toHaveCount(0);

  await page.getByRole("button", { name: "Flashcards" }).click();
  await expect
    .poll(() => api.sent[0])
    .toEqual({ text: "", action: { name: "make-flashcards" }, sources: ["src1"] });
  // The tray empties; the sent message lists the source.
  await expect(tray).toHaveCount(0);
  await expect(page.getByText("Cell Biology").first()).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath(`ingest-sent-${testInfo.project.name}.png`) });
});

test("a pasted link is ingested, failures show inline and can be removed", async ({ page }) => {
  const api = await mockApi(page);
  await page.goto("/");
  const socket = await api.socket;
  const box = page.getByRole("textbox", { name: /Ask/ });
  await box.focus();
  await page.evaluate(`(() => {
    const dt = new DataTransfer();
    dt.setData("text/plain", "https://example.org/osmosis");
    document.activeElement.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }),
    );
  })()`);
  await expect.poll(() => api.uploads[0]?.name).toBe("https://example.org/osmosis");
  await expect(box).toHaveValue("");
  const tray = page.getByRole("list", { name: "Attached files" });
  socket().send(
    job("job1", "https://example.org/osmosis", "web", {
      status: "error",
      stage: "Failed",
      error: "HTTP 404 from example.org",
    }),
  );
  await expect(tray.getByRole("alert")).toHaveText("HTTP 404 from example.org");
  await page.getByRole("button", { name: "Remove https://example.org/osmosis" }).click();
  await expect(tray).toHaveCount(0);
});

test("unsupported files are rejected; a running upload can be cancelled", async ({ page }) => {
  const api = await mockApi(page);
  await page.goto("/");
  await api.socket;
  await page.getByTestId("file-input").setInputFiles({
    name: "virus.exe",
    mimeType: "application/octet-stream",
    buffer: Buffer.from("MZ"),
  });
  await expect(page.getByText("virus.exe: this file type isn't supported.")).toBeVisible();
  expect(api.uploads).toHaveLength(0);

  await page.getByTestId("file-input").setInputFiles({
    name: "Spanish.apkg",
    mimeType: "application/zip",
    buffer: Buffer.from("PK"),
  });
  await page.getByRole("button", { name: "Cancel reading Spanish.apkg" }).click();
  await expect.poll(() => api.cancelled).toEqual(["job1"]);
  await expect(page.getByRole("list", { name: "Attached files" })).toHaveCount(0);
});

test("an Anki import offers to open the new deck", async ({ page }) => {
  const api = await mockApi(page, { withDeck: true });
  await page.goto("/");
  const socket = await api.socket;
  await page.getByTestId("file-input").setInputFiles({
    name: "Bio.apkg",
    mimeType: "application/zip",
    buffer: Buffer.from("PK"),
  });
  const tray = page.getByRole("list", { name: "Attached files" });
  await expect(tray).toContainText("Bio.apkg");
  socket().send(
    job("job1", "Bio.apkg", "anki", {
      status: "done",
      stage: "Done",
      objects: [{ id: "deck1", type: "deck", title: "Photosynthesis", count: 1 }],
      warnings: ["Kept the review schedule of 1 card."],
    }),
  );
  await expect(tray).toContainText("Anki · 1 card · Kept the review schedule of 1 card.");
  await tray.getByRole("button", { name: "Open" }).click();
  await expect(page.getByRole("tab", { name: "Photosynthesis" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
});
