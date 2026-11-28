import { expect, test, type Page } from "@playwright/test";
import { mockApi, REVIEW_DECK } from "./mock-api";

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

test("Feynman mode from the chat: explain, get a checklist, make cards for the gaps", async ({
  page,
}, testInfo) => {
  const api = await mockApi(page);
  await page.addInitScript(() => {
    localStorage.setItem(
      "mnemo-ui",
      JSON.stringify({ state: { activeWorkspaceId: "ws1" }, version: 0 }),
    );
  });
  await page.goto("/");
  await api.socket;
  await page.getByRole("button", { name: "Explain it" }).click();
  const dialog = page.getByRole("dialog", { name: "Explain it in your own words" });
  await dialog.getByLabel("Topic").fill("Chlorophyll");
  await dialog
    .getByLabel("Your explanation")
    .fill("Chlorophyll is the pigment in leaves that absorbs green light for photosynthesis.");
  await dialog.getByRole("button", { name: "Check my explanation" }).click();
  const result = dialog.getByTestId("feynman-result");
  await expect(result).toContainText("Chlorophyll absorbs light");
  await expect(result).toContainText("Why leaves look green");
  await expect(result).toContainText("It reflects green light.");
  await expect(result).toContainText("Checked against: Lecture 2");
  expect(api.feynmanCalls[0]?.topic).toBe("Chlorophyll");
  await page.screenshot({ path: testInfo.outputPath(`feynman-${testInfo.project.name}.png`) });

  await dialog.getByRole("button", { name: "Make cards for the gaps" }).click();
  await expect.poll(() => api.sent.at(-1)?.action?.name).toBe("make-flashcards");
  expect(api.sent.at(-1)?.text).toContain("Why leaves look green");
});

test("confusions: hint on the card and in review, comparison-card suggestion", async ({
  page,
}, info) => {
  const phone = info.project.name === "phone";
  const api = await mockApi(page, { deck: REVIEW_DECK, confusions: true });
  await openDeck(page, phone);
  await expect(page.getByTestId("confused-with").first()).toContainText(
    "Often confused with Which pigment is orange?",
  );

  await page.getByRole("button", { name: /Study \d+ due/ }).click();
  if (phone) await page.getByRole("button", { name: "Tap to reveal" }).click();
  else {
    await expect(page.getByRole("article", { name: "Card" })).toBeVisible();
    await page.keyboard.press("Space");
  }
  const answer = page.getByTestId("review-answer");
  await expect(answer).toBeVisible();
  await expect(page.getByTestId("confused-with").last()).toBeVisible();
  await page.getByRole("button", { name: "Explain it" }).last().click();
  await expect(page.getByRole("dialog", { name: "Explain it in your own words" })).toBeVisible();
  await expect(page.getByLabel("Topic")).toHaveValue("Which pigment absorbs light?");
  await page.keyboard.press("Escape");
  await api.socket;
});

test("review picker suggests a comparison card for a confused pair", async ({ page }) => {
  const api = await mockApi(page, { withDeck: true, confusions: true });
  await page.addInitScript(() => {
    localStorage.setItem(
      "mnemo-ui",
      JSON.stringify({ state: { activeWorkspaceId: "ws1" }, version: 0 }),
    );
  });
  await page.goto("/");
  await api.socket;
  const tab = page.getByRole("tab", { name: "Review" });
  if (await tab.isVisible()) await tab.click();
  else await page.getByRole("button", { name: "Review" }).first().click();
  const box = page.getByTestId("confusion-suggestions");
  await expect(box).toContainText("You often mix these up");
  await box.getByRole("button", { name: "Make a comparison card" }).click();
  await expect.poll(() => api.sent.at(-1)?.text ?? "").toContain("Carotene");
  await expect(box).toHaveCount(0);
});
