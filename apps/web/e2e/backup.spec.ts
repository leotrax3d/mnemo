import type { BackupInfo, BackupSettings } from "@mnemo/core";
import { expect, test } from "@playwright/test";
import { mockApi } from "./mock-api";

test("manages backups in local Settings without a live server", async ({ page }) => {
  const mock = await mockApi(page);
  const snapshot: BackupInfo = {
    id: "backup-a",
    createdAt: "2026-11-28T08:00:00.000Z",
    reason: "manual",
  };
  const snapshots: BackupInfo[] = [];
  let settings: BackupSettings = { directory: "/mnemo/data/backups", daily: 7, weekly: 4 };
  await page.route("**/api/backups", async (route) => {
    if (route.request().method() === "POST") {
      snapshots.push(snapshot);
      await route.fulfill({ json: snapshot, status: 201 });
    } else {
      await route.fulfill({ json: { local: true, settings, snapshots } });
    }
  });
  await page.route("**/api/backups/settings", async (route) => {
    settings = route.request().postDataJSON() as BackupSettings;
    await route.fulfill({ json: settings });
  });
  await page.route("**/api/backups/backup-a/restore", (route) =>
    route.fulfill({ json: { destination: "/mnemo/restored-2026-11-28" }, status: 201 }),
  );

  await page.goto("/");
  await mock.socket;
  await page.getByRole("button", { name: "Settings" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Settings" });
  await dialog.getByRole("tab", { name: "Backups" }).click();
  await expect(dialog.getByText("No backups yet.")).toBeVisible();
  await dialog.getByRole("button", { name: "Back up now" }).click();
  await expect(dialog.getByText("Backup saved.")).toBeVisible();
  await dialog.getByRole("button", { name: /Restore copy/ }).click();
  await expect(dialog.getByText("/mnemo/restored-2026-11-28", { exact: true })).toBeVisible();
  await dialog.getByLabel("Daily snapshots").fill("3");
  await dialog.getByLabel("Backup folder").fill("/external/backups");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect
    .poll(() => settings)
    .toEqual({ directory: "/external/backups", daily: 3, weekly: 4 });

  const overflow = await page.evaluate<number>(
    "document.documentElement.scrollWidth - document.documentElement.clientWidth",
  );
  expect(overflow).toBeLessThanOrEqual(0);
});
