import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { BUNDLE_FILE } from "./bundle-file.js";
import {
  GENERATED_NOTICE,
  SKILL_NAMES,
  fileState,
  loadSkills,
  parseFrontmatter,
  renderAgentsMd,
  renderClaudeSkill,
  renderPromptBundle,
  routeSkill,
  syncWorkspaceAgentFiles,
  wordCount,
  writeGenerated,
  writeGeneratedJson,
} from "./index.js";

const dirs: string[] = [];
function tmp(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "mnemo-skills-"));
  dirs.push(d);
  return d;
}
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

describe("skill sources", () => {
  const skills = loadSkills(true);

  it("loads all ten skills in order", () => {
    expect(skills.map((s) => s.name)).toEqual([...SKILL_NAMES]);
  });

  it("has WHEN-descriptions of ≤ 30 words, keywords and a complete body", () => {
    for (const s of skills) {
      expect(wordCount(s.description), s.name).toBeLessThanOrEqual(30);
      expect(s.description, s.name).toMatch(/^Use when /);
      expect(s.keywords.length, s.name).toBeGreaterThan(3);
      for (const section of ["## Tool sequence", "## Example"]) {
        expect(s.body, `${s.name} ${section}`).toContain(section);
      }
      expect(s.body, s.name).toMatch(/## (Quality rules|Rules)/);
      expect(s.body, s.name).toMatch(/```json\n\{"tool":"\w+","input":\{.*\}\}\n```/);
    }
  });

  it("ships 1-3 gold examples per skill", () => {
    for (const s of skills) {
      expect(s.examples.length, s.name).toBeGreaterThanOrEqual(1);
      expect(s.examples.length, s.name).toBeLessThanOrEqual(3);
    }
  });

  it("parses frontmatter and tolerates CRLF", () => {
    expect(parseFrontmatter("---\r\nname: x\r\ndescription: Use when y\r\n---\r\nBody")).toEqual({
      data: { name: "x", description: "Use when y" },
      body: "Body",
    });
    expect(parseFrontmatter("no frontmatter").data).toEqual({});
  });
});

describe("generated files", () => {
  const skills = loadSkills();

  it("renders Claude Code skills with frontmatter first and the header after it", () => {
    const file = path.join(tmp(), "SKILL.md");
    const first = skills.find((s) => s.name === "make-flashcards");
    if (!first) throw new Error("make-flashcards missing");
    writeGenerated(file, renderClaudeSkill(first));
    const text = fs.readFileSync(file, "utf8");
    expect(text).toMatch(
      new RegExp(
        `^---\\nname: make-flashcards\\ndescription: Use when .*\\n---\\n<!-- ${GENERATED_NOTICE} · hash:[0-9a-f]{12} -->\\n`,
      ),
    );
    expect(fileState(file)).toBe("generated");
  });

  it("detects user edits and foreign files, and never overwrites them silently", () => {
    const dir = tmp();
    const file = path.join(dir, "AGENTS.md");
    expect(writeGenerated(file, renderAgentsMd(skills)).action).toBe("written");
    expect(writeGenerated(file, renderAgentsMd(skills)).action).toBe("unchanged");

    fs.appendFileSync(file, "\nMy own rule.\n");
    expect(fileState(file)).toBe("edited");
    expect(writeGenerated(file, renderAgentsMd(skills)).action).toBe("skipped-edited");
    expect(fs.readFileSync(file, "utf8")).toContain("My own rule.");
    expect(writeGenerated(file, renderAgentsMd(skills), true).action).toBe("written");
    expect(fileState(file)).toBe("generated");

    const mine = path.join(dir, "mine.md");
    fs.writeFileSync(mine, "# Hand-written\n");
    expect(writeGenerated(mine, "x").action).toBe("skipped-foreign");
    expect(fs.readFileSync(mine, "utf8")).toBe("# Hand-written\n");
  });

  it("guards the JSON bundle the same way", () => {
    const file = path.join(tmp(), "bundle.json");
    const bundle = renderPromptBundle(skills);
    expect(writeGeneratedJson(file, bundle).action).toBe("written");
    expect(writeGeneratedJson(file, bundle).action).toBe("unchanged");
    const edited = JSON.parse(fs.readFileSync(file, "utf8")) as { preamble: string };
    edited.preamble = "changed";
    fs.writeFileSync(file, JSON.stringify(edited));
    expect(writeGeneratedJson(file, bundle).action).toBe("skipped-edited");
  });

  it("syncs all workspace targets", () => {
    const dir = tmp();
    const out = syncWorkspaceAgentFiles(dir, skills);
    expect(out).toHaveLength(SKILL_NAMES.length + 1);
    expect(out.every((o) => o.action === "written")).toBe(true);
    for (const s of SKILL_NAMES) {
      expect(fs.existsSync(path.join(dir, ".claude", "skills", s, "SKILL.md"))).toBe(true);
    }
    const agents = fs.readFileSync(path.join(dir, "AGENTS.md"), "utf8");
    expect(agents.startsWith(`<!-- ${GENERATED_NOTICE}`)).toBe(true);
    for (const s of SKILL_NAMES) expect(agents).toContain(`mnemo://guide/${s}`);
    // Compact: pointers only, no skill bodies.
    expect(agents.length).toBeLessThan(3500);
    expect(syncWorkspaceAgentFiles(dir, skills).every((o) => o.action === "unchanged")).toBe(true);
  });

  it("keeps the committed prompt bundle in sync with the skills", () => {
    const committed = JSON.parse(fs.readFileSync(BUNDLE_FILE, "utf8")) as { version: string };
    expect(committed.version, "run `pnpm skills:build`").toBe(renderPromptBundle(skills).version);
  });
});

describe("routeSkill", () => {
  const skills = loadSkills();
  const route = (req: { action?: string; text?: string }) => routeSkill(skills, req)?.name;

  it("prefers the UI action", () => {
    expect(route({ action: "make-quiz", text: "flashcards please" })).toBe("make-quiz");
  });

  it("routes free text by keywords", () => {
    expect(route({ text: "Make me flashcards about mitosis" })).toBe("make-flashcards");
    expect(route({ text: "Erstelle Vokabeln zum Thema Essen" })).toBe("make-vocab");
    expect(route({ text: "Can you give me a mind map of WW1?" })).toBe("make-mindmap");
    expect(route({ text: "quiz me on chapter 2" })).toBe("make-quiz");
    expect(route({ text: "summarize this chapter as a cheat sheet" })).toBe("make-sheet");
    expect(route({ text: "Show the Krebs cycle step by step" })).toBe("make-animation");
    expect(route({ text: "Why is my answer wrong?" })).toBe("explain-mistake");
    expect(route({ text: "I keep forgetting these, drill my weak spots" })).toBe(
      "practice-weak-spots",
    );
  });

  it("returns nothing for plain chat", () => {
    expect(route({ text: "hello there" })).toBeUndefined();
    expect(route({})).toBeUndefined();
  });
});
