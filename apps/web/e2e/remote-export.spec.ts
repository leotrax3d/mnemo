import { expect, test, type Page } from "@playwright/test";
import { mockApi, REVIEW_DECK } from "./mock-api";

async function noHorizontalOverflow(page: Page) {
  // A string expression: the e2e tsconfig has no DOM lib.
  const overflow = await page.evaluate<number>(
    "document.documentElement.scrollWidth - document.documentElement.clientWidth",
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

test("a remote device logs in, then sends the CSRF token with writes", async ({
  page,
}, testInfo) => {
  const api = await mockApi(page, { remoteLogin: true });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Log in to Mnemo" })).toBeVisible();
  await noHorizontalOverflow(page);
  await page.screenshot({ path: testInfo.outputPath(`login-${testInfo.project.name}.png`) });

  await page.getByRole("textbox", { name: "Password" }).fill("nope");
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByRole("alert")).toHaveText("wrong password");

  await page.getByRole("textbox", { name: "Password" }).fill("correct horse battery");
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByRole("heading", { name: "Log in to Mnemo" })).toHaveCount(0);
  await api.socket;

  await page.getByRole("button", { name: "Settings" }).first().click();
  await page.getByRole("tab", { name: "Remote access" }).click();
  await page.getByRole("button", { name: "Create code" }).click();
  await expect(page.getByText("K7QX-M2PA")).toBeVisible();
  expect(api.writeHeaders.at(-1)?.["x-mnemo-csrf"]).toBe("csrf-1");
});

test("Settings → Remote access: password first, then on, with a restart notice", async ({
  page,
}, testInfo) => {
  const api = await mockApi(page);
  await page.goto("/");
  await api.socket;
  await page.getByRole("button", { name: "Settings" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Settings" });
  await dialog.getByRole("tab", { name: "Remote access" }).click();
  const toggle = dialog.getByRole("checkbox", { name: "Allow other devices" });
  await expect(toggle).toBeDisabled();
  await expect(dialog).toContainText("Set a password first.");

  await dialog.getByLabel("New password").fill("short");
  await expect(dialog.getByRole("alert")).toContainText("At least 10 characters");
  await dialog.getByLabel("New password").fill("correct horse battery");
  await dialog.getByLabel("Repeat password").fill("correct horse batter");
  await expect(dialog.getByRole("alert")).toHaveText("The passwords don't match.");
  await dialog.getByLabel("Repeat password").fill("correct horse battery");
  await dialog.getByRole("button", { name: "Save password" }).click();
  await expect(toggle).toBeEnabled();
  // Local requests send no CSRF header.
  expect(api.writeHeaders.at(-1)?.["x-mnemo-csrf"]).toBeUndefined();

  await toggle.click();
  await expect(dialog).toContainText("Restart Mnemo to start listening on the network.");
  await noHorizontalOverflow(page);
  await page.screenshot({ path: testInfo.outputPath(`remote-${testInfo.project.name}.png`) });
});

test("the object header offers PDF and Anki export", async ({ page }) => {
  await mockApi(page, { deck: REVIEW_DECK });
  await page.addInitScript(() => {
    localStorage.setItem(
      "mnemo-ui",
      JSON.stringify({
        state: { activeWorkspaceId: "ws1", tabs: { ws1: { ids: ["deck1"], active: "deck1" } } },
        version: 0,
      }),
    );
  });
  await page.goto("/");
  if (test.info().project.name === "phone") {
    await page.getByRole("button", { name: "Library" }).click();
    await page.getByRole("button", { name: /Photosynthesis/ }).click();
  }
  await page.getByRole("button", { name: "Export" }).click();
  const pdf = page.getByRole("menuitem", { name: "Printable cards (PDF)" });
  const anki = page.getByRole("menuitem", { name: "Anki deck (.apkg)" });
  await expect(pdf).toHaveAttribute("href", "/api/workspaces/ws1/objects/deck1/export?format=pdf");
  await expect(anki).toHaveAttribute(
    "href",
    "/api/workspaces/ws1/objects/deck1/export?format=apkg",
  );
  await noHorizontalOverflow(page);
});
