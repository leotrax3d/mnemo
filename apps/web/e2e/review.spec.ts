import { expect, test, type Page } from "@playwright/test";
import { mockApi, REVIEW_DECK } from "./mock-api";

/** Opens the review deck: desktop restores the canvas tab, phone goes through Library. */
async function openDeck(page: Page, phone: boolean) {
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
  if (phone) {
    await page.getByRole("button", { name: "Library" }).click();
    await page.getByRole("button", { name: /Photosynthesis/ }).click();
  }
  await expect(page.getByText("Which pigment absorbs light?")).toBeVisible();
}

test("desktop review: Space reveals, keys 1-4 grade, Again comes back", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop");
  const api = await mockApi(page, { deck: REVIEW_DECK });
  await openDeck(page, false);

  await page.getByRole("button", { name: "Study 3 due" }).click();
  const review = page.getByTestId("review-desktop");
  const card = review.getByRole("article", { name: "Card" });
  await expect(card).toBeVisible();
  await expect(card).toHaveAttribute("style", /--c-green-fill/);
  await expect(review).toContainText("1 / 3");
  await expect(review.getByTestId("review-answer")).toHaveCount(0);

  await page.keyboard.press("Space");
  await expect(review.getByTestId("review-answer")).toHaveText("Chlorophyll");
  await page.keyboard.press("3");
  await expect.poll(() => api.reviews.at(-1)).toMatchObject({ itemId: "c1", grade: "good" });

  await page.keyboard.press("Space");
  await page.keyboard.press("1");
  await expect.poll(() => api.reviews.at(-1)).toMatchObject({ itemId: "c2", grade: "again" });

  // Cloze: the gap is hidden until revealed.
  await expect(review).toContainText("The Calvin cycle fixes […].");
  await page.keyboard.press("Space");
  await expect(review.getByTestId("review-answer")).toContainText("CO2");
  await page.getByRole("button", { name: /Easy/ }).click();
  await expect.poll(() => api.reviews.at(-1)).toMatchObject({ itemId: "c3", grade: "easy" });

  // The card graded "Again" is shown once more at the end.
  await expect(review).toContainText("Where do the light reactions run?");
  await expect(review).toContainText("4 / 4");
  await page.keyboard.press("Space");
  await page.keyboard.press("2");
  await expect.poll(() => api.reviews.length).toBe(4);
  expect(api.reviews.map((r) => r.grade)).toEqual(["good", "again", "easy", "hard"]);
  expect(api.reviews.every((r) => r.direction === "fwd")).toBe(true);

  await expect(page.getByTestId("review-done")).toContainText("4 reviewed · 1 again");
  await page.screenshot({ path: info.outputPath("review-done.png") });
  await page.getByRole("button", { name: "Back" }).click();
  await expect(page.getByRole("button", { name: /Study/ })).toBeVisible();
});

test("phone review: swipe right = Good, left = Again, buttons as fallback", async ({
  page,
}, info) => {
  test.skip(info.project.name !== "phone");
  const api = await mockApi(page, { deck: REVIEW_DECK });
  await openDeck(page, true);
  await page.getByRole("button", { name: "Study 3 due" }).click();
  const stack = page.getByRole("dialog", { name: "Review" });
  await expect(stack.getByTestId("swipe-card")).toHaveAttribute("style", /--c-green-fill/);

  const swipe = async (dx: number) => {
    const card = page.getByTestId("swipe-card");
    const box = await card.boundingBox();
    if (!box) throw new Error("no card");
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 3;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx / 2, y, { steps: 6 });
    await page.mouse.move(x + dx, y, { steps: 6 });
    await page.mouse.up();
  };

  // Below the ±120 px threshold the card snaps back and nothing is graded.
  await swipe(60);
  await page.waitForTimeout(300);
  expect(api.reviews).toHaveLength(0);
  await expect(stack).toContainText("Which pigment absorbs light?");

  await swipe(180);
  await expect.poll(() => api.reviews.at(-1)).toMatchObject({ itemId: "c1", grade: "good" });
  await expect(stack).toContainText("Where do the light reactions run?");

  await swipe(-180);
  await expect.poll(() => api.reviews.at(-1)).toMatchObject({ itemId: "c2", grade: "again" });

  await page.getByRole("button", { name: "Tap to reveal" }).click();
  await expect(stack.getByTestId("review-answer")).toContainText("CO2");
  await page.screenshot({ path: info.outputPath("swipe-revealed.png") });
  await page.getByRole("button", { name: "Got it" }).click();
  await expect.poll(() => api.reviews.at(-1)).toMatchObject({ itemId: "c3", grade: "good" });

  // c2 comes back; grade it with the Again button.
  await expect(stack).toContainText("Where do the light reactions run?");
  await page.getByRole("button", { name: "Again", exact: true }).click();
  await expect.poll(() => api.reviews.length).toBe(4);
  await expect(page.getByTestId("review-done")).toBeVisible();
});

test("deck inline edit sends an item patch", async ({ page }, info) => {
  const api = await mockApi(page, { deck: REVIEW_DECK });
  await openDeck(page, info.project.name === "phone");
  const card = page.getByTestId("deck-card").filter({ hasText: "Which pigment" });
  await card.hover();
  await card.getByRole("button", { name: "Edit card" }).click();
  const back = page.getByRole("textbox", { name: "Back" });
  await back.fill("Chlorophyll a and b");
  await page.getByRole("button", { name: "Save" }).click();
  await expect
    .poll(() => api.patches[0])
    .toMatchObject({
      method: "PATCH",
      body: { items: [{ id: "c1", back: "Chlorophyll a and b" }] },
    });
  await expect(page.getByText("Chlorophyll a and b")).toBeVisible();
});
