import { test } from "@playwright/test";

/** Manual visual check: SHOTS_DIR=<dir> pnpm exec playwright test zz-shots (skipped otherwise). */
const OUT = process.env.SHOTS_DIR ?? "";
const TYPES = ["deck", "vocab", "mindmap", "sheet", "quiz", "animation"];
for (const theme of ["light", "dark"]) {
  for (const type of TYPES) {
    test(`shot ${type} ${theme}`, async ({ page }, info) => {
      test.skip(!OUT);
      const errors: string[] = [];
      page.on("console", (m) => {
        if (m.type() === "error") errors.push(m.text());
      });
      page.on("pageerror", (e) => errors.push(String(e)));
      await page.goto(`/dev/gallery?type=${type}&theme=${theme}`);
      await page.waitForTimeout(type === "mindmap" || type === "sheet" ? 2500 : 1200);
      await page.screenshot({
        path: `${OUT}/${type}-${theme}-${info.project.name}.png`,
        fullPage: true,
      });
      if (errors.length)
        console.log(
          `ERRORS ${type} ${theme} ${info.project.name}:`,
          errors.join(" | ").slice(0, 600),
        );
    });
  }
}
