/** Lint score (0-100, from the server's object summaries) → badge level. */
export type QualityLevel = "good" | "fair" | "poor";

export function qualityLevel(score: number): QualityLevel {
  if (score >= 90) return "good";
  if (score >= 70) return "fair";
  return "poor";
}
