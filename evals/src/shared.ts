export { GRADES, OBJECT_TYPES } from "@mnemo/core";
export { SKILL_NAMES as SKILL_NAMES_FOR_EVALS } from "@mnemo/skills";

/** What a provider run produced, normalized across providers. */
export interface ToolCallRecord {
  name: string;
  ok: boolean;
  /** First line of the result (errors only), for the report. */
  error?: string;
}

export interface RunRecord {
  model: string;
  toolCalls: ToolCallRecord[];
  /** Final assistant reply. */
  reply: string;
  tokens: { input: number; cacheRead: number; cacheWrite: number; output: number };
  turns: number;
  durationMs: number;
  costUsd?: number;
  /** Provider-level failure (crash, timeout). The case fails. */
  error?: string;
}
