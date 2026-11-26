import type { Skill } from "./index.js";

/**
 * Picks the one skill to inject for providers where Mnemo runs the tool loop (Ollama, API keys).
 * A UI action (chip/button) maps directly; free text goes through a cheap keyword score.
 * Returns undefined when nothing matches, so plain chat stays cheap.
 */
export function routeSkill<S extends Pick<Skill, "name" | "keywords">>(
  skills: readonly S[],
  req: { action?: string | undefined; text?: string | undefined },
): S | undefined {
  if (req.action) {
    const direct = skills.find((s) => s.name === req.action);
    if (direct) return direct;
  }
  const text = ` ${(req.text ?? "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ")} `;
  if (!text.trim()) return undefined;
  let best: { skill: S; score: number } | undefined;
  for (const skill of skills) {
    let score = 0;
    for (const kw of skill.keywords) {
      const k = kw.replace(/[^\p{L}\p{N}]+/gu, " ").trim();
      if (k && text.includes(` ${k} `)) score += k.includes(" ") ? 2 : 1;
    }
    if (score > 0 && (!best || score > best.score)) best = { skill, score };
  }
  return best?.skill;
}
