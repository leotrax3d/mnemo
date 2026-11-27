import { useMemo } from "react";
import { toast } from "sonner";
import { t } from "@/i18n";
import type { AgentRequest } from "../env";

/** Learner's answer sent with a Tutor request made before grading. */
export const ASKED_BEFORE_GRADING = "not sure yet (asked for help)";

/** "Practice weak spots" for the session summary: asks the agent via the MCP prompt. */
export function usePracticeWeakSpots(
  ask: ((req: AgentRequest) => Promise<boolean>) | null,
): (() => void) | undefined {
  return useMemo(
    () =>
      ask
        ? () =>
            void ask({ text: "", action: "practice-weak-spots" }).then(
              (ok) => ok && toast(t("review.practiceSent")),
            )
        : undefined,
    [ask],
  );
}

/** Prompt text without Markdown marks, for one-line contexts. */
export function plain(md: string): string {
  return md
    .replace(/[*_`$>#]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}
