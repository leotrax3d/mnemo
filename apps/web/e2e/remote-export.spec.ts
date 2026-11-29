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

test("Settings → Remote access manages passwords without offering a raw LAN toggle", async ({
  page,
}, testInfo) => {
  const api = await mockApi(page);
  await page.goto("/");
  await api.socket;
  await page.getByRole("button", { name: "Settings" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Settings" });
  await dialog.getByRole("tab", { name: "Remote access" }).click();
  await expect(dialog.getByRole("checkbox", { name: "Allow other devices" })).toHaveCount(0);
  await expect(dialog).toContainText("Use the managed HTTPS homeserver installer");

  await dialog.getByLabel("New password").fill("short");
  await expect(dialog.getByRole("alert")).toContainText("At least 10 characters");
  await dialog.getByLabel("New password").fill("correct horse battery");
  await dialog.getByLabel("Repeat password").fill("correct horse batter");
  await expect(dialog.getByRole("alert")).toHaveText("The passwords don't match.");
  await dialog.getByLabel("Repeat password").fill("correct horse battery");
  await dialog.getByRole("button", { name: "Save password" }).click();
  await expect(dialog).toContainText("Change password");
  // Local requests send no CSRF header.
  expect(api.writeHeaders.at(-1)?.["x-mnemo-csrf"]).toBeUndefined();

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
  await expect(page.getByRole("menuitem", { name: "Share link" })).toHaveCount(0);
  await noHorizontalOverflow(page);
});

test("authenticated HTTPS export creates, copies, and revokes an expiring link", async ({
  page,
  baseURL,
}) => {
  const origin = "https://mnemo.test";
  const url = `${origin}/share#${"a".repeat(43)}`;
  if (!baseURL) throw new Error("Missing Vite test URL");
  // Serve Vite's assets at a synthetic HTTPS origin.
  await page.route(`${origin}/**`, async (route) => {
    const response = await route.fetch({ url: route.request().url().replace(origin, baseURL) });
    return route.fulfill({ response });
  });
  await mockApi(page, { deck: REVIEW_DECK });
  await page.route("**/api/auth/status", (route) =>
    route.fulfill({ json: { remote: true, local: false, authenticated: true, csrf: "csrf-1" } }),
  );
  const path = "**/api/subjects/ws1/objects/deck1/share-links";
  let attempts = 0;
  await page.route(path, (route) => {
    expect(route.request().method()).toBe("POST");
    expect(route.request().headers()["x-mnemo-csrf"]).toBe("csrf-1");
    expect(route.request().postDataJSON()).toEqual({ expiresInMinutes: 15 });
    attempts += 1;
    if (attempts === 1) return route.fulfill({ status: 409, json: { error: "Try again." } });
    return route.fulfill({
      status: 201,
      json: { id: "link1", url, expiresAt: new Date(Date.now() + 15 * 60_000).toISOString() },
    });
  });
  await page.route(`${path}/link1`, (route) => {
    expect(route.request().method()).toBe("DELETE");
    expect(route.request().headers()["x-mnemo-csrf"]).toBe("csrf-1");
    return route.fulfill({ status: 204 });
  });
  await page.addInitScript(() => {
    localStorage.setItem(
      "mnemo-ui",
      JSON.stringify({
        state: { activeWorkspaceId: "ws1", tabs: { ws1: { ids: ["deck1"], active: "deck1" } } },
        version: 0,
      }),
    );
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (value: string) => sessionStorage.setItem("test-clipboard", value),
      },
    });
  });

  await page.goto(origin);
  if (test.info().project.name === "phone") {
    await page.getByRole("button", { name: "Library" }).click();
    await page.getByRole("button", { name: /Photosynthesis/ }).click();
  }
  const exportMenu = page.getByRole("button", { name: "Export" });
  await exportMenu.click();
  await page.getByRole("menuitem", { name: "Share link" }).click();
  const dialog = page.getByRole("dialog", { name: "Share link" });
  await dialog.getByText("15 minutes", { exact: true }).click();
  await expect(dialog.getByRole("radio", { name: "15 minutes" })).toBeChecked();
  const create = dialog.getByRole("button", { name: "Create link" });
  await create.click();
  await expect(dialog.getByRole("alert")).toHaveText("Try again.");
  await create.click();
  await expect(dialog.getByRole("textbox", { name: "Share URL" })).toHaveValue(url);
  await noHorizontalOverflow(page);
  await dialog.getByRole("button", { name: "Copy link" }).click();
  await expect(dialog.getByRole("status")).toHaveText("Link copied.");
  expect(await page.evaluate("sessionStorage.getItem('test-clipboard')")).toBe(url);

  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(exportMenu).toBeFocused();
  await exportMenu.click();
  await page.getByRole("menuitem", { name: "Share link" }).click();
  await dialog.getByRole("button", { name: "Revoke link" }).click();
  await expect(dialog.getByRole("status")).toHaveText("Link revoked.");
  await expect(dialog.getByRole("textbox", { name: "Share URL" })).toHaveCount(0);
});
