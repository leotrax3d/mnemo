import { expect, test, type Page } from "@playwright/test";
import { mockApi, REVIEW_DECK } from "./mock-api";

/**
 * README media (skipped unless DOCS_MEDIA=<dir>): phone swipe-review frames for the GIF
 * (`docs/media/make-gif.sh` turns them into swipe-review.gif) and a desktop deck screenshot.
 * Animations stay on here (the other specs reduce motion).
 */
const OUT = process.env.DOCS_MEDIA ?? "";
test.use({ reducedMotion: "no-preference" });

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
  await expect(page.getByText("Which pigment absorbs light?").first()).toBeVisible();
}

test("swipe review frames", async ({ page }, info) => {
  test.skip(!OUT || info.project.name !== "phone");
  await mockApi(page, { deck: REVIEW_DECK });
  await openDeck(page, true);
  await page.getByRole("button", { name: "Study 3 due" }).click();
  await expect(page.getByRole("dialog", { name: "Review" })).toBeVisible();
  let n = 0;
  const frame = async (repeat = 1) => {
    for (let i = 0; i < repeat; i++)
      await page.screenshot({ path: `${OUT}/frames/f${String(n++).padStart(3, "0")}.png` });
  };
  const swipe = async (dx: number) => {
    const card = page.getByTestId("swipe-card");
    const box = await card.boundingBox();
    if (!box) throw new Error("no card");
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 3;
    await page.mouse.move(x, y);
    await page.mouse.down();
    for (let s = 1; s <= 10; s++) {
      await page.mouse.move(x + (dx * s) / 10, y + s * 2);
      await frame();
    }
    await page.mouse.up();
    for (let s = 0; s < 6; s++) {
      await page.waitForTimeout(40);
      await frame();
    }
  };
  await frame(6);
  await page.getByRole("button", { name: "Tap to reveal" }).click();
  await page.waitForTimeout(150);
  await frame(8);
  await swipe(200);
  await frame(8);
  await page.getByRole("button", { name: "Tap to reveal" }).click();
  await page.waitForTimeout(150);
  await frame(6);
  await swipe(-200);
  await frame(10);
});

test("desktop deck screenshot", async ({ page }, info) => {
  test.skip(!OUT || info.project.name !== "desktop");
  await mockApi(page, { deck: REVIEW_DECK });
  await openDeck(page, false);
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${OUT}/deck-desktop.png` });
});
