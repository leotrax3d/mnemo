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
        await expect(page.getByText("Nothing open")).toBeVisible();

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
