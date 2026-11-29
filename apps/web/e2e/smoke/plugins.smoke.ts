import { expect, test } from "@playwright/test";

test("plugin Settings and dynamically imported timeline renderer", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const setupStatus = page.waitForResponse((response) => response.url().endsWith("/api/setup"));
  await page.goto("/");
  const wizard = page.getByRole("dialog", { name: "Set up Mnemo" });
  const subjectButton = page.getByRole("button", { name: "New subject" }).first();
  const { completed } = (await (await setupStatus).json()) as { completed: boolean };
  if (!completed) {
    await wizard.getByRole("button", { name: "Skip setup" }).click();
    await expect(wizard).toHaveCount(0);
  }

  await page.getByRole("button", { name: "Settings", exact: true }).first().click();
  const settings = page.getByRole("dialog", { name: "Settings" });
  await settings.getByRole("tab", { name: "Plugins" }).click();
  const fixture = settings.getByRole("article").filter({ hasText: "permission-fixture" });
  await expect(fixture).toContainText("Permission approval required");
  await fixture.getByRole("button", { name: "Approve permissions" }).click();
  await expect(fixture.getByText("active", { exact: true })).toBeVisible();
  await fixture.getByRole("button", { name: "Revoke permissions" }).click();
  await expect(fixture.getByText("denied", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");

  await subjectButton.click();
  const createSubject = page.getByRole("dialog", { name: "New subject" });
  const groupName = createSubject.getByLabel("Group name");
  if (await groupName.isVisible()) await groupName.fill("History");
  await createSubject.getByLabel("Subject name").fill("Timeline browser test");
  await createSubject.getByRole("button", { name: "Create subject" }).click();
  await expect(createSubject).toHaveCount(0);
  const workspaces = await (await page.request.get("/api/workspaces")).json();
  const workspace = workspaces.find(
    (item: { name: string }) => item.name === "Timeline browser test",
  );
  const tools = await (await page.request.get("/api/plugins/tools")).json();
  const create = tools.find((tool: { name: string }) => tool.name.includes("timeline_create"));
  const response = await page.request.post(
    `/api/workspaces/${workspace.id}/plugins/tools/${create.name}`,
    {
      data: {
        title: "Aviation milestones",
        events: [
          { id: "powered", title: "Powered flight", date: "1903-12-17" },
          { id: "jet", title: "Jet flight", date: "1939-08" },
        ],
      },
    },
  );
  expect(response.ok()).toBeTruthy();

  await page.getByRole("button", { name: "Plugin objects" }).click();
  const library = page.getByRole("dialog", { name: "Plugin objects" });
  await library.getByRole("button", { name: "Aviation milestones" }).click();
  await expect(library.getByRole("heading", { name: "Powered flight" })).toBeVisible();
  await library.getByRole("button", { name: "Date this event" }).click();
  await library.getByRole("textbox", { name: /Date/ }).fill("1903-12-17");
  await library.getByRole("button", { name: "Check date" }).click();
  await expect(library.getByText("Correct.")).toBeVisible();
  expect(errors).toEqual([]);
});
