import { expect, test } from "@playwright/test";
import { mockApi } from "./mock-api";

test.describe("UI language", () => {
  test.use({ locale: "en-US" });

  test("switches without reload, persists, and follows the browser by default", async ({
    page,
  }, testInfo) => {
    const mock = await mockApi(page);
    await page.goto("/");
    await mock.socket;
    await expect(page.getByText("Start with a source or a question")).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("lang", "en");

    // Same document throughout: a reload would drop this marker.
    await page.evaluate("window.__noReload = true");

    await page.getByRole("button", { name: "Settings" }).first().click();
    const dialog = page.getByRole("dialog", { name: "Settings" });
    await dialog.getByRole("tab", { name: "General" }).click();
    await dialog.getByRole("radio", { name: "Deutsch" }).click();

    await expect(page.getByRole("dialog", { name: "Einstellungen" })).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("lang", "de");
    await page.screenshot({
      path: testInfo.outputPath(`${testInfo.project.name}-de-settings.png`),
    });
    await page.keyboard.press("Escape");
    await expect(page.getByText("Starte mit einer Quelle oder einer Frage")).toBeVisible();
    expect(await page.evaluate("window.__noReload === true")).toBe(true);

    await page.reload();
    await mock.socket;
    await expect(page.getByText("Starte mit einer Quelle oder einer Frage")).toBeVisible();

    // Back to the system default (browser is en-US).
    await page.getByRole("button", { name: "Einstellungen" }).first().click();
    const de = page.getByRole("dialog", { name: "Einstellungen" });
    await de.getByRole("tab", { name: "Allgemein" }).click();
    await de.getByRole("radio", { name: "Systemstandard" }).click();
    await expect(page.getByRole("dialog", { name: "Settings" })).toBeVisible();
  });

  test("uses the browser language when it is German", async ({ browser }) => {
    const context = await browser.newContext({ locale: "de-DE" });
    const page = await context.newPage();
    await mockApi(page);
    await page.goto("/");
    await expect(page.getByText("Starte mit einer Quelle oder einer Frage")).toBeVisible();
    await context.close();
  });
});
