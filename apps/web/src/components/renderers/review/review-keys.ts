import type { Grade } from "@mnemo/core";
import { useEffect } from "react";
import type { ReviewQueue } from "./use-review-queue";

export const GRADE_KEYS: { grade: Grade; key: string }[] = [
  { grade: "again", key: "1" },
  { grade: "hard", key: "2" },
  { grade: "good", key: "3" },
  { grade: "easy", key: "4" },
];

function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return Boolean(el?.closest("input, textarea, select, [contenteditable=true]"));
}

/** Space reveals, 1-4 grade, Escape closes. */
export function useReviewKeys(
  q: ReviewQueue,
  onClose: () => void,
  enabled = true,
  onTutor?: () => void,
) {
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target)) return;
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
        return;
      }
      if (q.status !== "ready") return;
      if ((e.key === "t" || e.key === "T") && onTutor) {
        e.preventDefault();
        onTutor();
        return;
      }
      // Math units are answered in their input; after the check, Enter/Space apply the result.
      if (q.current?.face.custom?.kind === "math") {
        if (q.revealed && q.auto && (e.key === " " || e.key === "Enter")) {
          e.preventDefault();
          q.grade(q.auto.correct ? "good" : "again");
        }
        return;
      }
      if ((e.key === " " || e.key === "Enter") && !q.revealed) {
        e.preventDefault();
        q.reveal();
        return;
      }
      const hit = GRADE_KEYS.find((g) => g.key === e.key);
      if (hit && q.revealed) {
        e.preventDefault();
        q.grade(hit.grade);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [q, onClose, enabled, onTutor]);
}
