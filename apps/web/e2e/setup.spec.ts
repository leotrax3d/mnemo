import { expect, test } from "@playwright/test";
import { mockApi } from "./mock-api";

test("first run: the setup wizard walks through all steps and can be finished", async ({
  page,
}, testInfo) => {
  await mockApi(page, { firstRun: true });
  await page.goto("/");
  const dialog = page.getByRole("dialog", { name: "Set up Mnemo" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("Step 1 of 7")).toBeVisible();
  await expect(dialog.getByText(/Everything stays on this computer/)).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath(`setup-welcome-${testInfo.project.name}.png`),
  });

  await dialog.getByRole("button", { name: "Next" }).click();
  await expect(dialog.getByText("Where should Mnemo keep your learning data?")).toBeVisible();
  await dialog.getByRole("button", { name: "Use suggested" }).click();
  await dialog.getByRole("button", { name: "Use this folder" }).click();
  await expect(dialog.getByText(/after a restart/)).toBeVisible();

  await dialog.getByRole("button", { name: "Next" }).click();
  await expect(dialog.getByText("Connect an AI agent")).toBeVisible();
  const claude = dialog.getByTestId("agent-claude-code");
  await claude.getByRole("button", { name: "Test connection" }).click();
  await expect(claude.getByRole("status")).toContainText("used Mnemo's tools");
  await page.screenshot({ path: testInfo.outputPath(`setup-agents-${testInfo.project.name}.png`) });

  await dialog.getByRole("button", { name: "Next" }).click();
  await expect(dialog.getByText("Which agent should Mnemo use?")).toBeVisible();
  await expect(dialog.getByText("Recommended")).toBeVisible();

  await dialog.getByRole("button", { name: "Next" }).click();
  await expect(dialog.getByText("Review on your phone (optional)")).toBeVisible();

  await dialog.getByRole("button", { name: "Next" }).click();
  await dialog.getByRole("textbox", { name: "Name" }).fill("Biology");
  await dialog.getByRole("button", { name: "Create workspace" }).click();

  await expect(dialog.getByText("A 30-second tour")).toBeVisible();
  const overflow = await page.evaluate<number>(
    "document.documentElement.scrollWidth - document.documentElement.clientWidth",
  );
  expect(overflow).toBeLessThanOrEqual(0);
  await dialog.getByRole("button", { name: "Start learning" }).click();
  await expect(dialog).toHaveCount(0);
});

test("the wizard stays closed once setup is complete; Settings → Diagnostics shows fixes", async ({
  page,
}) => {
  const api = await mockApi(page);
  await page.goto("/");
  await api.socket;
  await expect(page.getByRole("dialog", { name: "Set up Mnemo" })).toHaveCount(0);
  await page.getByRole("button", { name: "Settings" }).first().click();
  await expect(page.getByText("Auto-approve deletions")).toBeVisible();
  await page.getByRole("tab", { name: "Diagnostics" }).click();
  const codex = page.getByTestId("check-agent:codex");
  await expect(codex).toContainText("npm install -g @openai/codex");
  await codex.getByRole("button", { name: "Fix" }).click();
  await expect(page.getByRole("link", { name: "Download diagnostics (.zip)" })).toBeVisible();
  await page.getByRole("button", { name: "Open setup wizard" }).click();
  await expect(page.getByRole("dialog", { name: "Set up Mnemo" })).toBeVisible();
});
