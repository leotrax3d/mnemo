import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    passWithNoTests: true,
    projects: [
      "apps/web",
      {
        test: {
          name: "node",
          environment: "node",
          include: [
            "apps/server/src/**/*.test.ts",
            "packages/*/src/**/*.test.ts",
            "evals/src/**/*.test.ts",
          ],
        },
      },
    ],
  },
});
