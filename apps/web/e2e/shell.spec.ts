import { expect, test } from "@playwright/test";
import { mockApi } from "./mock-api";

for (const scheme of ["light", "dark"] as const) {
  test.describe(`${scheme} mode`, () => {
    test.use({ colorScheme: scheme });

    test("renders the shell", async ({ page }, testInfo) => {
      await mockApi(page);
      await page.goto("/");
      const html = page.locator("html");
      if (scheme === "dark") await expect(html).toHaveClass(/dark/);
      else await expect(html).not.toHaveClass(/dark/);
      await expect(html).toHaveCSS("color-scheme", scheme);

      if (testInfo.project.name === "phone") {
        const nav = page.getByRole("navigation", { name: "Primary" });
        await expect(nav).toBeVisible();
        for (const label of ["Chat", "Library", "Review", "Stats"]) {
          await expect(nav.getByRole("button", { name: label })).toBeVisible();
        }
        await expect(page.getByText("Start with a source or a question")).toBeVisible();
        await page.screenshot({ path: testInfo.outputPath(`phone-chat-${scheme}.png`) });
        await nav.getByRole("button", { name: "Stats" }).click();
        await expect(page.getByRole("heading", { name: "Today" })).toBeVisible();
        await expect(nav.getByRole("button", { name: "Stats" })).toHaveAttribute(
          "aria-current",
          "page",
        );
        await expect(nav.getByRole("button", { name: "Chat" })).not.toHaveAttribute("aria-current");
        await expect(page.getByTestId("streak")).toHaveText("5 days");
      } else {
        await expect(page.getByRole("complementary", { name: "Workspaces" })).toBeVisible();
        await expect(page.getByRole("button", { name: "Biology" })).toBeVisible();
        await expect(page.getByRole("region", { name: "Chat" })).toBeVisible();
        await expect(page.getByRole("region", { name: "Canvas" })).toHaveCount(0);
        await expect(page.getByRole("button", { name: "Open canvas" })).toBeVisible();

        await page.getByRole("button", { name: "Collapse sidebar" }).click();
        await expect(page.getByRole("button", { name: "Expand sidebar" })).toBeVisible();
        await page.screenshot({ path: testInfo.outputPath(`desktop-collapsed-${scheme}.png`) });
        await page.getByRole("button", { name: "Expand sidebar" }).click();
      }

      await page.screenshot({
        path: testInfo.outputPath(`${testInfo.project.name}-${scheme}.png`),
        fullPage: true,
      });
    });
  });
}

test("desktop centers chat, opens a resizable canvas, and preserves drafts and tabs", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name === "phone", "Uses the desktop layout");
  await mockApi(page, { withDeck: true });
  await page.goto("/");
  const chat = page.getByRole("region", { name: "Chat" });
  const composer = chat.getByRole("textbox", { name: /Ask/ });
  const canvas = page.getByRole("region", { name: "Canvas" });
  await composer.fill("Keep this draft");
  const centered = await chat.boundingBox();
  const composerBox = await composer.boundingBox();
  expect(centered).not.toBeNull();
  expect(composerBox).not.toBeNull();
  if (!centered || !composerBox) throw new Error("Expected visible chat and composer");
  expect(
    Math.abs(composerBox.x + composerBox.width / 2 - centered.x - centered.width / 2),
  ).toBeLessThan(20);
  await expect(canvas).toHaveCount(0);

  await page.getByRole("button", { name: "Search" }).click();
  await page.getByRole("combobox").fill("Photosynthesis");
  await page
    .getByRole("option", { name: /Photosynthesis/ })
    .first()
    .click();
  await expect(canvas.getByRole("tab", { name: "Photosynthesis" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(composer).toHaveValue("Keep this draft");
  const width = async () => (await chat.boundingBox())?.width ?? 0;
  await expect.poll(width).toBeLessThan(centered.width * 0.7);
  const initialWidth = await width();
  await page.getByRole("separator").press("ArrowRight");
  await expect.poll(width).toBeGreaterThan(initialWidth);

  await chat.getByRole("button", { name: "Close canvas" }).click();
  await expect(canvas).toHaveCount(0);
  await expect.poll(width).toBeGreaterThan(centered.width - 10);
  await expect(composer).toHaveValue("Keep this draft");
  await chat.getByRole("button", { name: "Open canvas" }).click();
  await expect(canvas.getByRole("tab", { name: "Photosynthesis" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await canvas.getByRole("button", { name: "Close Photosynthesis" }).click();
  await expect(canvas).toHaveCount(0);
});
