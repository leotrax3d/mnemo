import { expect, test, type Page } from "@playwright/test";
import { mockApi, REVIEW_DECK, type MockApi } from "./mock-api";

async function start(page: Page): Promise<MockApi> {
  const api = await mockApi(page, { deck: REVIEW_DECK });
  await page.addInitScript(() => {
    localStorage.setItem(
      "mnemo-ui",
      JSON.stringify({ state: { activeWorkspaceId: "ws1" }, version: 0 }),
    );
  });
  await page.goto("/");
  return api;
}

/** The mock server doesn't emit events; play what the real one sends after each review. */
async function emitReviews(api: MockApi) {
  const ws = (await api.socket)();
  for (const r of api.reviews) {
    ws.send(
      JSON.stringify({
        kind: "review.recorded",
        workspaceId: "ws1",
        objectId: "deck1",
        itemId: r.itemId,
        origin: "api",
      }),
    );
  }
}

async function noHorizontalOverflow(page: Page) {
  // A string expression: the e2e tsconfig has no DOM lib.
  const overflow = await page.evaluate<number>(
    "document.documentElement.scrollWidth - document.documentElement.clientWidth",
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

test("desktop: stats, mixed review with tutor, missed card, live stats", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop");
  const errors: string[] = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  const api = await start(page);

  await page.getByRole("button", { name: "Stats", exact: true }).click();
  const stats = page.getByTestId("stats-page");
  await expect(stats.getByTestId("streak")).toHaveText("5 days");
  await expect(stats).toContainText("Current streak · best 19");
  await expect(stats).toContainText("91%");
  await expect(stats.getByRole("img", { name: /Last 12 weeks/ })).toBeVisible();
  await expect(stats.getByTestId("forecast").getByRole("listitem")).toHaveCount(7);
  await expect(stats.getByRole("button", { name: "Start review: Biology" })).toBeVisible();
  await page.screenshot({ path: info.outputPath("stats-desktop.png") });

  await stats.getByRole("button", { name: "Start review · 3 cards" }).click();
  const review = page.getByTestId("review-desktop");
  await expect(review).toContainText("All workspaces");
  await expect(review).toContainText("1 / 3");
  await expect(review).toContainText("Photosynthesis"); // object title in mixed sessions
  await expect(review.getByRole("article", { name: "Card" })).toHaveAttribute(
    "style",
    /--c-green-fill/,
  );

  // Tutor before grading: T reveals the answer and explains the card.
  await page.keyboard.press("t");
  const box = review.getByTestId("tutor-box");
  await expect(box).toContainText("Why do leaves look green?");
  await expect(review.getByTestId("review-answer")).toHaveText("Chlorophyll");
  expect(api.tutorCalls[0]).toMatchObject({
    objectId: "deck1",
    itemId: "c1",
    provider: "claude-code",
  });
  await page.screenshot({ path: info.outputPath("tutor-desktop.png") });

  // Grading closes it; "Again" offers an explanation of the missed card.
  await page.keyboard.press("1");
  await expect(box).toHaveCount(0);
  await expect.poll(() => api.reviews.at(-1)).toMatchObject({ itemId: "c1", grade: "again" });
  const missed = review.getByTestId("missed-row");
  await expect(missed).toContainText("Which pigment absorbs light?");
  await missed.getByRole("button", { name: /Explain/ }).click();
  await expect(review.getByTestId("tutor-box")).toContainText("Which pigment absorbs light?");
  expect(api.tutorCalls[1]).toMatchObject({ itemId: "c1" });
  expect(api.tutorCalls[1]?.answer).toBeUndefined();

  for (let i = 0; i < 3; i++) {
    await page.keyboard.press("Space");
    await page.keyboard.press("3");
  }
  const done = page.getByTestId("review-done");
  await expect(done).toContainText("4 reviewed · 1 again");
  await expect(done.getByTestId("done-check")).toBeVisible();
  await done.getByRole("button", { name: "Practice weak spots" }).click();
  await expect.poll(() => api.sent.at(-1)?.action?.name).toBe("practice-weak-spots");

  // Stats update live from review events.
  await done.getByRole("button", { name: "Back" }).click();
  await page.getByRole("button", { name: "Stats", exact: true }).click();
  await emitReviews(api);
  await expect(
    page.getByTestId("stats-page").locator("div", { hasText: /^Reviewed4$/ }),
  ).toBeVisible();
  expect(errors).toEqual([]);
});

test("phone: Stats tab, swipe review with tutor, Review tab picker", async ({ page }, info) => {
  test.skip(info.project.name !== "phone");
  await page.emulateMedia({ colorScheme: "dark" });
  const api = await start(page);

  await page.getByRole("button", { name: "Stats", exact: true }).click();
  await expect(page.getByTestId("streak")).toHaveText("5 days");
  await noHorizontalOverflow(page);
  await page.screenshot({ path: info.outputPath("stats-phone.png"), fullPage: true });

  await page.getByRole("button", { name: "Review", exact: true }).click();
  const picker = page.getByTestId("review-picker");
  await expect(picker).toContainText("0 due · 3 new");
  await noHorizontalOverflow(page);
  await picker.getByRole("button", { name: "Start review: All workspaces" }).click();

  const stack = page.getByRole("dialog", { name: "Review" });
  await expect(stack).toContainText("Which pigment absorbs light?");
  const card = stack.getByTestId("swipe-card");
  await expect(card).toHaveAttribute("style", /--c-green-fill/);
  await expect(card).toHaveCSS("background-color", /^color\(srgb /);
  await stack.getByRole("button", { name: "Tutor" }).click();
  await expect(stack.getByTestId("tutor-box")).toContainText("Why do leaves look green?");
  await page.screenshot({ path: info.outputPath("tutor-phone.png") });

  for (let i = 0; i < 3; i++) await stack.getByRole("button", { name: "Got it" }).click();
  await expect(page.getByTestId("review-done")).toContainText("3 reviewed · 0 again");
  expect(api.reviews.map((r) => r.grade)).toEqual(["good", "good", "good"]);

  await page.getByTestId("review-done").getByRole("button", { name: "Back" }).click();
  await expect(picker).toBeVisible();
  await page.getByRole("button", { name: "Stats", exact: true }).click();
  await emitReviews(api);
  await expect(
    page.getByTestId("stats-page").locator("div", { hasText: /^Reviewed3$/ }),
  ).toBeVisible();
});

test("phone: daily mix follows the planned order and finishes after the chosen reviews", async ({
  page,
}, info) => {
  test.skip(info.project.name !== "phone");
  const api = await start(page);
  let queue: "error" | "ready" | "empty" = "error";
  await page.route("**/api/subjects/ws1/daily-mix?*", async (route) => {
    const url = new URL(route.request().url());
    expect(url.searchParams.get("durationSeconds")).toBe("120");
    if (queue === "error") {
      await route.fulfill({ status: 503, json: { error: "Queue unavailable" } });
      return;
    }
    await route.fulfill({
      json: {
        steps: (queue === "ready" ? ["c2", "c1"] : []).map((itemId) => ({
          kind: "review",
          objectId: "deck1",
          itemId,
          direction: "fwd",
          due: "2026-11-27T09:00:00Z",
        })),
      },
    });
  });

  await page.getByRole("button", { name: "Review", exact: true }).click();
  const picker = page.getByTestId("review-picker");
  await expect(picker.getByRole("heading", { name: "Daily mix" })).toBeVisible();
  await noHorizontalOverflow(page);
  const budget = picker.getByRole("spinbutton", { name: "Time budget (minutes)" });
  await expect(budget).toHaveValue("15");
  await budget.fill("2");
  await picker.getByRole("button", { name: "Start daily mix" }).click();

  const stack = page.getByRole("dialog", { name: "Review" });
  await expect(stack).toContainText("Queue unavailable");
  queue = "ready";
  await stack.getByRole("button", { name: "Try again" }).click();
  const card = stack.getByTestId("swipe-card");
  await expect(card).toContainText("Where do the light reactions run?");
  await stack.getByRole("button", { name: "Again", exact: true }).click();
  await expect(card).toContainText("Which pigment absorbs light?");
  await stack.getByRole("button", { name: "Got it" }).click();
  const summary = stack.getByTestId("review-done");
  await expect(summary).toContainText("2 reviewed · 1 again");
  await expect.poll(() => api.reviews.map(({ itemId }) => itemId)).toEqual(["c2", "c1"]);

  queue = "empty";
  await summary.getByRole("button", { name: "Back" }).click();
  await budget.fill("2");
  await picker.getByRole("button", { name: "Start daily mix" }).click();
  await expect(stack).toContainText("No due reviews fit this time budget.");
});

for (const project of ["desktop", "phone"]) {
  test(`${project}: learning-mode attempts in stats and plugin steps in the daily mix`, async ({
    page,
  }, info) => {
    test.skip(info.project.name !== project);
    const api = await mockApi(page, {
      deck: REVIEW_DECK,
      pluginAttempts: [{ plugin: "@mnemo/sentence_builder", attempts: 4, correct: 3, total: 4 }],
    });
    await page.addInitScript(() => {
      localStorage.setItem(
        "mnemo-ui",
        JSON.stringify({ state: { activeWorkspaceId: "ws1" }, version: 0 }),
      );
    });
    const objectPath = "/api/workspaces/ws1/plugins/%40mnemo%2Fsentence_builder/objects/obj-1";
    const graded: unknown[] = [];
    let reviewError = true;
    await page.route(`**${objectPath}/review`, async (route) => {
      if (route.request().method() === "POST") {
        graded.push(route.request().postDataJSON());
        await route.fulfill({ json: {} });
        return;
      }
      if (reviewError) {
        reviewError = false;
        await route.fulfill({ status: 503, json: { error: "Plugin unavailable" } });
        return;
      }
      await route.fulfill({
        json: [
          {
            id: "sentence",
            prompt: "Build a sentence from: dog / the / sees",
            answer: "The dog sees.",
          },
        ],
      });
    });
    await page.route("**/api/subjects/ws1/daily-mix?*", (route) =>
      route.fulfill({
        json: {
          steps: [
            {
              kind: "review",
              id: "plugin:@mnemo/sentence_builder:obj-1:sentence",
              mode: "@mnemo/sentence_builder",
              plugin: "@mnemo/sentence_builder",
              objectId: "obj-1",
              itemId: "sentence",
              due: "2026-11-27T08:00:00Z",
              expectedSeconds: 20,
            },
            {
              kind: "review",
              id: "deck1:c1:fwd",
              mode: "deck",
              objectId: "deck1",
              itemId: "c1",
              direction: "fwd",
              due: "2026-11-27T09:00:00Z",
              expectedSeconds: 20,
            },
          ],
          expectedSeconds: 40,
          remainingSeconds: 860,
          unscheduledReviewIds: [],
          weakGaps: [],
        },
      }),
    );
    await page.goto("/");

    await page.getByRole("button", { name: "Stats", exact: true }).first().click();
    const attempts = page.getByTestId("plugin-attempts");
    await expect(attempts).toContainText("sentence builder");
    await expect(attempts).toContainText("4 attempts · 75% correct");
    if (project === "phone") await noHorizontalOverflow(page);

    await page.getByRole("button", { name: "Review", exact: true }).first().click();
    await page
      .getByTestId("review-picker")
      .getByRole("button", { name: "Start daily mix" })
      .click();
    const steps = page.getByTestId("plugin-mix-steps");
    await expect(steps).toContainText("Learning mode · 1 of 1");
    await expect(steps).toContainText("Plugin unavailable");
    await steps.getByRole("button", { name: "Try again" }).click();
    await expect(steps).toContainText("Build a sentence from: dog / the / sees");
    if (project === "phone") await noHorizontalOverflow(page);
    await steps.getByRole("button", { name: "Show answer" }).click();
    await expect(steps.getByTestId("plugin-answer")).toHaveText("The dog sees.");
    await steps.getByRole("button", { name: "Good", exact: true }).click();
    await expect.poll(() => graded).toEqual([{ itemId: "sentence", grade: "good" }]);

    // Core steps follow in the regular runner.
    await expect(page.getByText("Which pigment absorbs light?").first()).toBeVisible();
    expect(api.reviews).toEqual([]);
  });
}
