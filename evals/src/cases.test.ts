import { loadSkills } from "@mnemo/skills";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { PLUGIN_PACKAGES, loadCases } from "./case.js";

const PACKAGES_DIR = path.resolve(import.meta.dirname, "../../packages");

describe("eval cases", () => {
  const cases = loadCases();

  it("parse, have unique IDs and point at existing fixtures", () => {
    expect(new Set(cases.map((c) => c.id)).size).toBe(cases.length);
    for (const c of cases) {
      if (c.fixture)
        expect(fs.existsSync(path.join(import.meta.dirname, "../fixtures", c.fixture))).toBe(true);
    }
  });

  it("cover every learning-mode skill twice and install the plugin they expect", () => {
    for (const skill of loadSkills().filter((s) => s.plugin)) {
      const own = cases.filter((c) => c.skill === skill.name);
      expect(own.length, skill.name).toBeGreaterThanOrEqual(2);
      for (const c of own) {
        expect(c.expect.pluginCreates?.plugin, c.id).toBe(skill.plugin);
        const manifests = c.plugins.map(
          (folder) =>
            (
              JSON.parse(
                fs.readFileSync(path.join(PACKAGES_DIR, folder, "mnemo.plugin.json"), "utf8"),
              ) as { name: string }
            ).name,
        );
        expect(manifests, c.id).toContain(skill.plugin);
      }
    }
    expect(PLUGIN_PACKAGES.every((p) => fs.existsSync(path.join(PACKAGES_DIR, p)))).toBe(true);
  });
});
