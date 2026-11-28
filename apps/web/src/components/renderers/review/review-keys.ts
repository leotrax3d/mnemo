import type { Grade } from "@mnemo/core";
import { useEffect } from "react";
import {
  SequenceMatcher,
  eventChord,
  isTypingTarget,
  parseBinding,
  type ShortcutId,
} from "@/lib/shortcuts";
import { currentBindings } from "@/stores/shortcuts";
import type { ReviewQueue } from "./use-review-queue";

export const GRADE_KEYS: { grade: Grade; key: string }[] = [
  { grade: "again", key: "1" },
  { grade: "hard", key: "2" },
  { grade: "good", key: "3" },
  { grade: "easy", key: "4" },
];

const REVIEW_IDS: ShortcutId[] = [
  "review.reveal",
  "review.again",
  "review.hard",
  "review.good",
  "review.easy",
  "review.tutor",
  "review.close",
];

/** Reveal, grade (1-4 by default), tutor and close; keys follow Settings → Keyboard. */
export function useReviewKeys(
  q: ReviewQueue,
  onClose: () => void,
  enabled = true,
  onTutor?: () => void,
) {
  useEffect(() => {
    if (!enabled) return;
    const matcher = new SequenceMatcher();
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || isTypingTarget(e.target)) return;
      const chord = eventChord(e);
      if (!chord) return;
      // Enter keeps working as "show answer" / "continue" next to the remappable reveal key.
      const enter = chord.key === "enter" && !chord.mod && !chord.alt;
      const b = currentBindings();
      const hit = enter
        ? { id: "review.reveal" as const }
        : matcher.feed(
            chord,
            REVIEW_IDS.map((id) => ({ id, chords: parseBinding(b[id]) ?? [] })),
            Date.now(),
          );
      if (hit === null || hit === "pending") {
        if (hit === "pending") e.preventDefault();
        return;
      }
      if (hit.id === "review.close") {
        e.preventDefault();
        onClose();
        return;
      }
      if (q.status !== "ready") return;
      // Math units are answered in their input; afterwards reveal/continue applies the result.
      if (q.current?.face.custom?.kind === "math") {
        if (q.revealed && q.auto && hit.id === "review.reveal") {
          e.preventDefault();
          q.grade(q.auto.correct ? "good" : "again");
        }
        return;
      }
      if (hit.id === "review.tutor") {
        if (onTutor) {
          e.preventDefault();
          onTutor();
        }
        return;
      }
      if (hit.id === "review.reveal") {
        if (!q.revealed) {
          e.preventDefault();
          q.reveal();
        }
        return;
      }
      const grade = hit.id.slice("review.".length) as "again" | "hard" | "good" | "easy";
      if (q.revealed) {
        e.preventDefault();
        q.grade(grade);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [q, onClose, enabled, onTutor]);
}
