import { expect, test, type Page } from "@playwright/test";
import { mockApi } from "./mock-api";

/** Drags from one point to another, in percent of the element's box. */
async function dragIn(page: Page, selector: string, from: [number, number], to: [number, number]) {
  const box = await page.locator(selector).first().boundingBox();
  if (!box) throw new Error(`no box for ${selector}`);
  const at = ([x, y]: [number, number]) =>
    [box.x + (box.width * x) / 100, box.y + (box.height * y) / 100] as const;
  await page.mouse.move(...at(from));
  await page.mouse.down();
  await page.mouse.move(...at([(from[0] + to[0]) / 2, (from[1] + to[1]) / 2]), { steps: 4 });
  await page.mouse.move(...at(to), { steps: 4 });
  await page.mouse.up();
}

test.describe("image occlusion", () => {
  test("confirm a proposal, draw a mask, rename it, then study hide-one and hide-all", async ({
    page,
  }) => {
    await page.goto("/dev/gallery?type=image_occlusion&state=filled");
    const view = page.getByTestId("image_occlusion-filled");
    await expect(view.getByTestId("occlusion-mask")).toHaveCount(4);
    await expect(view.getByText("1 to confirm")).toBeVisible();

    // The agent's proposal: confirm it.
    await view.getByRole("button", { name: "Confirm", exact: true }).click();
    await expect(view.getByText("Proposed by the agent")).toHaveCount(0);

    // Draw a new rectangle in an empty corner and name it.
    await dragIn(
      page,
      "[data-testid=image_occlusion-filled] [data-testid=occlusion-svg]",
      [80, 70],
      [95, 85],
    );
    await expect(view.getByTestId("occlusion-mask")).toHaveCount(5);
    const label = view.getByLabel("Answer").last();
    await label.fill("Cytoplasm");
    await label.press("Enter");
    await expect(view.getByLabel("Answer").last()).toHaveValue("Cytoplasm");

    // Study: 5 confirmed masks; one is covered at a time.
    await view.getByRole("button", { name: /Study 5 due/ }).click();
    const face = page.getByTestId("occlusion-face");
    await expect(face).toBeVisible();
    await expect(face.locator("[aria-label='Hidden label']")).toHaveCount(1);
    await page.keyboard.press("Space");
    await expect(page.getByTestId("review-answer")).toContainText("Nucleus");
    await page.keyboard.press("3");
    await page.getByRole("button", { name: "End review" }).click();

    // Hide all: every other mask is covered too.
    await view.getByRole("radio", { name: "Hide all" }).click();
    await view.getByRole("button", { name: /Study/ }).click();
    await expect(face.locator("ellipse, rect").filter({ visible: true })).toHaveCount(5);
  });

  test("New object dialog uploads an image and opens the occlusion editor", async ({
    page,
  }, testInfo) => {
    await mockApi(page);
    await page.goto("/");
    if (testInfo.project.name === "phone")
      await page.getByRole("button", { name: "Library" }).click();
    await page.getByRole("button", { name: "New object" }).first().click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("radio", { name: "Image occlusion" }).click();
    await expect(dialog.getByRole("button", { name: "Create" })).toBeDisabled();
    await dialog.getByLabel("Choose image").setInputFiles({
      name: "heart.png",
      mimeType: "image/png",
      buffer: Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
        "base64",
      ),
    });
    await expect(dialog.getByLabel("Title")).toHaveValue("heart");
    await dialog.getByRole("button", { name: "Create" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole("heading", { name: "heart" })).toBeVisible();
    await expect(page.getByText(/No masks yet/)).toBeVisible();
  });
});

test.describe("math generator", () => {
  test("review grades a computed answer automatically", async ({ page }) => {
    await page.goto("/dev/gallery?type=math_generator&state=filled");
    const view = page.getByTestId("math_generator-filled");
    await expect(view.getByTestId("math-template")).toHaveCount(3);
    await view.getByRole("button", { name: /Study 3 due/ }).click();

    // First template: distance / time, rounded to 1 decimal.
    const question = await page.getByRole("article").innerText();
    const m = /travels (\d+(?:\.\d+)?) km in (\d+(?:\.\d+)?) h/.exec(question);
    expect(m).not.toBeNull();
    const answer = (Number(m?.[1]) / Number(m?.[2])).toFixed(1);
    await page.getByTestId("math-input").fill(`${answer} km/h`);
    await page.getByTestId("math-input").press("Enter");
    await expect(page.getByTestId("math-result")).toHaveText("Correct");
    await page.keyboard.press("Enter");

    // Second: a wrong answer is graded "Again" and comes back at the end.
    await page.getByTestId("math-input").fill("1");
    await page.getByRole("button", { name: "Check" }).click();
    await expect(page.getByTestId("math-result")).toContainText("Not quite");
    await page.getByTestId("math-continue").click();
    await expect(page.getByText(/3 \/ 4/)).toBeVisible();
  });

  test("editor validates formulas and rejects unsafe input", async ({ page }) => {
    await page.goto("/dev/gallery?type=math_generator&state=filled");
    const view = page.getByTestId("math_generator-filled");
    await view.getByRole("button", { name: "Add template" }).click();
    await view
      .getByLabel("Question with {variables}")
      .fill("A box holds {a} rows of {b}. How many?");
    await view.getByLabel("Name 1").fill("a");
    await view.getByRole("button", { name: "Add variable" }).click();
    await view.getByLabel("Name 2").fill("b");
    await view.getByLabel("Answer formula").fill("import({}, {override: true})");
    await expect(view.getByTestId("math-problem")).toContainText('function "import" not allowed');
    await expect(view.getByRole("button", { name: "Save" })).toBeDisabled();
    await view.getByLabel("Answer formula").fill("a*b");
    await expect(view.getByText(/Example:/)).toBeVisible();
    await view.getByRole("button", { name: "Save" }).click();
    await expect(view.getByTestId("math-template")).toHaveCount(4);
  });

  test("phone: math units can't be swiped and continue with the computed grade", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/dev/gallery?type=math_generator&state=filled");
    await page
      .getByRole("button", { name: /Study 3 due/ })
      .first()
      .click();
    await expect(page.getByTestId("review-swipe")).toBeVisible();
    await expect(page.getByRole("button", { name: "Got it" })).toHaveCount(0);
    await page.getByTestId("math-input").fill("0");
    await page.getByTestId("math-input").press("Enter");
    await page.getByTestId("math-continue").click();
    await expect(page.getByText(/2 \/ 4/)).toBeVisible();
  });
});
