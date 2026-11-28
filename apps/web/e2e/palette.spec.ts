import { expect, test, type Page } from "@playwright/test";
import { mockApi, REVIEW_DECK } from "./mock-api";

const MOD = process.platform === "darwin" ? "Meta" : "Control";

async function start(page: Page, withDeck = true) {
  const api = await mockApi(page, withDeck ? { deck: REVIEW_DECK } : {});
  await page.addInitScript(() => {
    if (!localStorage.getItem("mnemo-ui"))
      localStorage.setItem(
        "mnemo-ui",
        JSON.stringify({ state: { activeWorkspaceId: "ws1" }, version: 0 }),
      );
  });
  await page.goto("/");
  await expect(page.getByRole("region", { name: "Chat" }).first()).toBeVisible();
  return api;
}

test.describe("command palette", () => {
  test.skip(({ isMobile }) => isMobile, "keyboard flows are desktop");

  test("Ctrl+K searches cards and sources and opens the object", async ({ page }) => {
    await start(page);
    await page.keyboard.press(`${MOD}+k`);
    const palette = page.getByRole("dialog", { name: "Command palette" });
    await expect(palette).toBeVisible();
    await palette.getByRole("combobox").fill("pigment");
    const hit = palette.getByRole("option", { name: /Which pigment absorbs light/ });
    await expect(hit).toBeVisible();
    await hit.click();
    await expect(palette).toBeHidden();
    await expect(page.getByRole("tab", { name: "Photosynthesis" })).toBeVisible();

    await page.keyboard.press(`${MOD}+k`);
    await palette.getByRole("combobox").fill("thylakoid");
    await expect(palette.getByRole("option", { name: /thylakoid membrane/ })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(palette).toBeHidden();
  });

  test("runs commands: new object, settings, theme", async ({ page }) => {
    await start(page);
    await page.keyboard.press(`${MOD}+k`);
    await page.getByRole("combobox").fill("new object");
    await page.getByRole("option", { name: /New object/ }).click();
    await expect(page.getByRole("dialog", { name: "New object" })).toBeVisible();
    await page.keyboard.press("Escape");

    await page.keyboard.press(`${MOD}+k`);
    await page.getByRole("combobox").fill("dark mode");
    await page.getByRole("option", { name: /Toggle dark mode/ }).click();
    await expect(page.locator("html")).toHaveClass(/dark/);

    await page.keyboard.press(`${MOD}+k`);
    await page.getByRole("combobox").fill("open settings");
    await page.getByRole("option", { name: /Open settings/ }).click();
    await expect(page.getByRole("dialog", { name: "Settings" })).toBeVisible();
  });

  test("Ctrl+K works from the chat box, plain keys don't", async ({ page }) => {
    await start(page);
    const box = page.getByRole("textbox", { name: /Ask|Message|source/ }).first();
    await box.click();
    await box.pressSequentially("g s ?");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(box).toHaveValue("g s ?");
    await page.keyboard.press(`${MOD}+k`);
    await expect(page.getByRole("dialog", { name: "Command palette" })).toBeVisible();
  });
});

test.describe("keyboard shortcuts", () => {
  test.skip(({ isMobile }) => isMobile, "keyboard flows are desktop");

  test("? opens the cheat sheet; g s, g r and g w navigate", async ({ page }) => {
    await start(page);
    await page.locator("body").press("?");
    const help = page.getByRole("dialog", { name: "Keyboard shortcuts" });
    await expect(help.getByTestId("shortcuts-help")).toContainText("Command palette");
    await page.keyboard.press("Escape");

    await page.keyboard.press("g");
    await page.keyboard.press("s");
    await expect(page.getByRole("heading", { name: "Today" }).first()).toBeVisible();

    await page.keyboard.press("g");
    await page.keyboard.press("r");
    await expect(page.getByTestId("review-desktop")).toBeVisible();
    await page.keyboard.press("Escape");

    await page.keyboard.press("g");
    await page.keyboard.press("w");
    await expect(page.getByPlaceholder("Switch workspace…")).toBeVisible();
  });

  test("Ctrl+1 switches tabs and Ctrl+N starts a new chat", async ({ page }) => {
    await mockApi(page, { deck: REVIEW_DECK });
    await page.addInitScript(() =>
      localStorage.setItem(
        "mnemo-ui",
        JSON.stringify({
          state: {
            activeWorkspaceId: "ws1",
            tabs: { ws1: { ids: ["deck1"], active: null } },
            activeSession: { ws1: "s1" },
          },
          version: 0,
        }),
      ),
    );
    await page.goto("/");
    await page.getByRole("heading", { name: "Chat" }).click();
    await page.keyboard.press(`${MOD}+1`);
    await expect(page.getByRole("tab", { name: "Photosynthesis" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await page.keyboard.press(`${MOD}+n`);
    await expect(page.locator("[data-composer-input]")).toBeFocused();
  });

  test("remapped shortcuts apply, conflicts are refused, review keys follow", async ({ page }) => {
    await start(page);
    await page.keyboard.press(`${MOD}+k`);
    await page.getByRole("combobox").fill("open settings");
    await page.getByRole("option", { name: /Open settings/ }).click();
    const settings = page.getByRole("dialog", { name: "Settings" });
    await settings.getByRole("tab", { name: "Keyboard" }).click();

    // Stats: g s → alt+s
    await settings.getByRole("button", { name: "Change shortcut for Stats" }).click();
    await page.keyboard.press("Alt+s");
    await expect(settings.getByTestId("key-row-nav.stats")).toContainText("Alt");

    // Conflict: "Again" can't take the "Good" key.
    await settings.getByRole("button", { name: "Change shortcut for Again" }).click();
    await page.keyboard.press("3");
    await expect(settings.getByRole("alert")).toContainText("Already used by “Good”");

    // Good: 3 → j
    await settings.getByRole("button", { name: "Change shortcut for Good" }).click();
    await page.keyboard.press("j");
    await expect(settings.getByTestId("key-row-review.good")).toContainText("J");
    await expect(settings.getByTestId("key-recorder")).toHaveCount(0);
    await page.keyboard.press("Escape");

    await page.keyboard.press("Alt+s");
    await expect(page.getByRole("heading", { name: "Today" }).first()).toBeVisible();

    await page.keyboard.press("g");
    await page.keyboard.press("r");
    await expect(page.getByTestId("review-desktop")).toBeVisible();
    await page.getByRole("article").click();
    await page.keyboard.press("Space");
    await expect(page.getByTestId("review-answer")).toBeVisible();
    await page.keyboard.press("3");
    await expect(page.getByText("1 / 3")).toBeVisible();
    await page.keyboard.press("j");
    await expect(page.getByText("2 / 3")).toBeVisible();
  });
});
