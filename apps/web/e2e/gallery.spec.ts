import { expect, test } from "@playwright/test";

const TYPES = [
  "deck",
  "vocab",
  "mindmap",
  "sheet",
  "quiz",
  "animation",
  "image_occlusion",
  "math_generator",
] as const;
const MODES = ["fade_text", "sort_into", "sentence_builder", "memory_palace"] as const;

for (const theme of ["light", "dark"] as const) {
  test(`gallery renders every renderer and state (${theme})`, async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(m.text());
    });
    await page.goto(`/dev/gallery?theme=${theme}`);
    await expect(page.locator("html")).toHaveClass(
      new RegExp(theme === "dark" ? "dark" : "^(?!.*dark)"),
    );
    for (const type of TYPES) {
      for (const state of ["filled", "empty", "loading", "error"]) {
        await expect(page.getByTestId(`${type}-${state}`)).toBeVisible();
      }
    }
    for (const mode of MODES) {
      for (const state of ["initial", "checked"]) {
        await expect(page.getByTestId(`${mode}-${state}`).locator("form")).toBeVisible();
      }
    }
    await expect(page.getByTestId("memory_palace-checked")).toContainText("Mercury");
    await expect(page.getByTestId("deck-filled").getByTestId("deck-card")).toHaveCount(7);
    await expect(page.getByTestId("mindmap-filled").getByTestId("mm-node")).toHaveCount(15);
    await expect(page.getByTestId("sheet-filled").locator("figure.mermaid svg")).toBeVisible();
    await expect(page.getByTestId("sheet-filled").locator(".katex").first()).toBeVisible();
    // No horizontal overflow at this width.
    const overflow = await page.evaluate<number>(
      "document.documentElement.scrollWidth - innerWidth",
    );
    expect(overflow).toBeLessThanOrEqual(0);
    expect(errors).toEqual([]);
  });
}

test("mind map: select a node, Expand node sends a scoped agent request, rename patches", async ({
  page,
}) => {
  await page.goto("/dev/gallery?type=mindmap&state=filled");
  const map = page.getByTestId("mindmap-filled");
  const node = map.getByTestId("mm-node").filter({ hasText: "Respiratory chain" });
  await node.click();
  await page.getByRole("button", { name: "Expand node" }).click();
  await expect(page.getByText("Agent request: expand-node")).toBeVisible();
  await expect(page.getByText(/"nodeId":"m3"/)).toBeVisible();

  await node.click();
  await page.getByRole("button", { name: "Edit" }).click();
  const input = page.getByLabel("Node label");
  await input.fill("Electron transport chain");
  await input.press("Enter");
  await expect(
    map.getByTestId("mm-node").filter({ hasText: "Electron transport chain" }),
  ).toBeVisible();

  // Collapse a branch: its 3 children disappear.
  await map.getByRole("button", { name: "Hide child nodes" }).first().click();
  await expect(map.getByTestId("mm-node")).toHaveCount(12);

  // Add a child: it flashes.
  await map.getByTestId("mm-node").filter({ hasText: "Fermentation" }).click();
  await page.getByRole("button", { name: "Add child node" }).click();
  await page.getByLabel("Node label").press("Enter");
  await expect(map.locator("[data-flash]")).toHaveCount(1);
});

test("mind map: workspace palette and editable node colors, shapes and theme", async ({
  page,
}, info) => {
  test.skip(info.project.name === "phone", "Nested menu hover is exercised on desktop.");
  await page.goto("/dev/gallery?type=mindmap&state=filled");
  const map = page.getByTestId("mindmap-filled");
  const node = map.getByTestId("mm-node").filter({ hasText: "Citric acid cycle" });
  await expect(node).toHaveAttribute("data-hue", "amber");
  await expect(node).toHaveAttribute("data-shape", "note");
  await node.click();
  await page.getByRole("button", { name: "Node style" }).click();
  await page.getByRole("menuitem", { name: "Color", exact: true }).hover();
  await page.getByRole("menuitemradio", { name: "Pink", exact: true }).click();
  await expect(node).toHaveAttribute("data-hue", "pink");
  await expect(
    map.getByTestId("mm-node").filter({ hasText: "Mitochondrial matrix" }),
  ).toHaveAttribute("data-hue", "pink");

  await map.getByRole("button", { name: "Style", exact: true }).click();
  await page.getByRole("menuitem", { name: "Theme", exact: true }).hover();
  await page.getByRole("menuitemradio", { name: "Sketch", exact: true }).click();
  const root = map.getByTestId("mm-node").filter({ hasText: "Cell respiration" });
  await expect(root).toHaveAttribute("data-shape", "rounded");
  await expect(map.locator(".react-flow__edge-path")).toHaveCount(14);
});

test("vocab trainer accepts answers without accents or articles", async ({ page }) => {
  await page.goto("/dev/gallery?type=vocab&state=filled");
  await page.getByRole("button", { name: /Practice/ }).click();
  const trainer = page.getByTestId("vocab-trainer");
  await expect(trainer.getByTestId("trainer-prompt")).toHaveText("la maison");
  await trainer.getByLabel("Type the answer").fill("the House");
  await trainer.getByLabel("Type the answer").press("Enter");
  await expect(trainer.getByTestId("trainer-feedback")).toHaveText("Correct.");
  await trainer.getByRole("button", { name: "Next" }).click();
  // Reverse direction: accents may be left out but are pointed out.
  await expect(trainer.getByTestId("trainer-prompt")).toHaveText("house");
  await trainer.getByLabel("Type the answer").fill("maison");
  await trainer.getByLabel("Type the answer").press("Enter");
  await expect(trainer.getByTestId("trainer-feedback")).toContainText("Correct");
  await trainer.getByRole("button", { name: "Next" }).click();
  // Multiple choice.
  await page.getByRole("radio", { name: "Choose" }).click();
  await trainer.getByRole("button", { name: "garden", exact: true }).click();
  await expect(trainer.getByTestId("trainer-feedback")).toHaveText("Correct.");
});

test("quiz runner shows feedback and results", async ({ page }) => {
  await page.goto("/dev/gallery?type=quiz&state=filled");
  await page.getByRole("button", { name: "Start quiz" }).click();
  await page.getByText("Cytoplasm", { exact: true }).click();
  await page.getByRole("button", { name: "Check" }).click();
  await expect(page.getByTestId("quiz-feedback")).toContainText("Right");
  await page.getByRole("button", { name: "Next question" }).click();
  await page.getByText("Pyruvate", { exact: true }).click();
  await page.getByRole("button", { name: "Check" }).click();
  await expect(page.getByTestId("quiz-feedback")).toContainText("Not quite");
  await page.getByRole("button", { name: "Next question" }).click();
  await page.getByText("False", { exact: true }).click();
  await page.getByRole("button", { name: "Check" }).click();
  await page.getByRole("button", { name: "Next question" }).click();
  await page.getByLabel("Your answer").fill("oxygen");
  await page.getByRole("button", { name: "Check" }).click();
  await page.getByRole("button", { name: "See results" }).click();
  await expect(page.getByTestId("quiz-results")).toContainText("3 / 4");
  await expect(page.getByRole("button", { name: "Retry 1 wrong" })).toBeVisible();
});

test("animation player steps, scrubs and plays", async ({ page }) => {
  await page.goto("/dev/gallery?type=animation&state=filled");
  const player = page.getByTestId("animation-player");
  await expect(player.getByTestId("step-title")).toHaveText("Glycolysis");
  await page.getByRole("button", { name: "Next step" }).click();
  await expect(player.getByTestId("step-title")).toHaveText("Citric acid cycle");
  await page.getByRole("button", { name: "Step 4: ATP synthase" }).click();
  await expect(player.getByTestId("step-title")).toHaveText("ATP synthase");
  await expect(page.getByRole("button", { name: "Play again" })).toBeVisible();
  await player.getByRole("slider").focus();
  await page.keyboard.press("Home");
  await expect(player.getByTestId("step-title")).toHaveText("Glycolysis");
  await expect(player.getByTestId("scene")).toBeVisible();
});
