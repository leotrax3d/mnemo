import { expect, test, type Page } from "@playwright/test";
import { mockApi } from "./mock-api";

async function openStats(page: Page) {
  const tab = page.getByRole("tab", { name: "Stats" });
  if (await tab.isVisible()) await tab.click();
  else await page.getByRole("button", { name: "Stats" }).first().click();
  await expect(page.getByTestId("stats-page")).toBeVisible();
}

async function noOverflow(page: Page) {
  const overflow = await page.evaluate<number>(
    "document.documentElement.scrollWidth - document.documentElement.clientWidth",
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

test("study plan: set an exam date, see the countdown, target and a warning", async ({ page }) => {
  const api = await mockApi(page, { withDeck: true });
  await page.goto("/");
  await api.socket;
  await openStats(page);
  await page.getByRole("button", { name: "Plan for an exam" }).click();
  const dialog = page.getByRole("dialog", { name: /Study plan/ });
  await dialog.getByLabel("Exam date").fill("2026-12-10");
  await dialog.getByRole("button", { name: "Save plan" }).click();
  await expect(dialog.getByText("12 days to the exam")).toBeVisible();
  await expect(dialog.getByText("Today: 82 cards, about 30 min")).toBeVisible();
  await expect(dialog.getByRole("alert")).toContainText("70 new cards a day is a lot");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("plan-facts")).toContainText("12 days to the exam");
  await noOverflow(page);
});

test("exam simulation: timed questions, self-check, grade and weak topics", async ({
  page,
}, testInfo) => {
  const api = await mockApi(page, { withDeck: true });
  await page.goto("/");
  await api.socket;
  await openStats(page);
  await page.getByRole("button", { name: "Simulate an exam" }).click();
  await page.getByRole("button", { name: "Start exam" }).click();

  const runner = page.getByTestId("exam-runner");
  await expect(runner.getByRole("timer")).toContainText(/\d+:\d\d/);
  await expect(runner.getByText("Question 1 of 3")).toBeVisible();
  // Q1: free-text card.
  await runner.getByRole("textbox", { name: "Your answer" }).fill("chlorophyll");
  await runner.getByRole("button", { name: "Next" }).click();
  // Q2: true/false.
  await runner.getByRole("button", { name: "True" }).click();
  await runner.getByRole("button", { name: "Next" }).click();
  // Q3: put in order (wrong order left as is costs points).
  await runner.getByRole("button", { name: "Move up: Light absorbed" }).click();
  await noOverflow(page);
  await page.screenshot({ path: testInfo.outputPath(`exam-${testInfo.project.name}.png`) });
  await runner.getByRole("button", { name: "Finish exam" }).click();

  await expect(runner.getByText("Check your answers")).toBeVisible();
  await runner.getByRole("button", { name: "Right" }).click();
  await runner.getByRole("button", { name: "Show result" }).click();
  await expect(runner.getByTestId("exam-grade")).toHaveText("2");
  await expect(runner.getByText("3 of 3 points (100%)")).toBeVisible();
  await runner.getByRole("button", { name: "Done" }).click();
  await expect(runner).toHaveCount(0);
  await expect(page.getByRole("list", { name: "Recent results" })).toContainText("100%");
});
