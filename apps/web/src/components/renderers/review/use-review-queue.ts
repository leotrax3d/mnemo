import type { Grade } from "@mnemo/core";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import type { QueueUnit, ReviewSource } from "./review-source";

export type { QueueUnit } from "./review-source";

export interface AutoResult {
  correct: boolean;
  /** What the learner typed. */
  given: string;
}

export interface ReviewQueue {
  status: "loading" | "error" | "ready" | "done";
  error: string | null;
  units: QueueUnit[];
  index: number;
  current: QueueUnit | undefined;
  /** Units after the current one (for the swipe stack). */
  upcoming: QueueUnit[];
  revealed: boolean;
  reveal(): void;
  /** Auto-graded units (math): reveals with a computed result; grading then uses it. */
  auto: AutoResult | null;
  revealWith(result: AutoResult): void;
  grade(g: Grade): void;
  counts: Record<Grade, number>;
  reviewed: number;
  /** The last unit graded "Again" while the next one is shown (cleared by the next grade). */
  lastMissed: QueueUnit | null;
  /** Time spent on graded cards, ms. */
  timeMs: number;
  reload(): void;
}

const ZERO: Record<Grade, number> = { again: 0, hard: 0, good: 0, easy: 0 };

/**
 * One review session over a source's queue. Grading moves on at once; the request runs in the
 * background. "Again" shows the unit once more at the end of the session.
 */
export function useReviewQueue(source: ReviewSource): ReviewQueue {
  const [units, setUnits] = useState<QueueUnit[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [index, setIndex] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [auto, setAuto] = useState<AutoResult | null>(null);
  const [counts, setCounts] = useState<Record<Grade, number>>(ZERO);
  const [lastMissed, setLastMissed] = useState<QueueUnit | null>(null);
  const [timeMs, setTimeMs] = useState(0);
  const [attempt, setAttempt] = useState(0);
  /** When the current card appeared (set when the queue loads and on every grade). */
  const shownAt = useRef(0);
  const requeued = useRef(new Set<string>());
  // The latest source; the queue loads once per session, later edits don't reshuffle it.
  const src = useRef(source);
  useEffect(() => {
    src.current = source;
  }, [source]);

  useEffect(() => {
    let cancelled = false;
    src.current.load().then(
      (list) => {
        if (cancelled) return;
        setUnits(list);
        setIndex(0);
        setRevealed(false);
        shownAt.current = Date.now();
      },
      (e: unknown) => !cancelled && setError((e as Error).message),
    );
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  const current = units?.[index];

  const grade = useCallback(
    (g: Grade) => {
      if (!current || !units) return;
      const durationMs = Math.min(3_600_000, Date.now() - shownAt.current);
      src.current
        .grade(current, { grade: g, durationMs })
        .catch((e: unknown) => toast.error((e as Error).message));
      setCounts((c) => ({ ...c, [g]: c[g] + 1 }));
      setTimeMs((ms) => ms + durationMs);
      setLastMissed(g === "again" ? current : null);
      const base = `${current.objectId}:${current.itemId}:${current.direction}`;
      if (g === "again" && src.current.repeatMisses !== false && !requeued.current.has(base)) {
        requeued.current.add(base);
        setUnits([...units, { ...current, key: `${base}:1` }]);
      }
      setIndex((i) => i + 1);
      setRevealed(false);
      setAuto(null);
      shownAt.current = Date.now();
    },
    [current, units],
  );

  const reveal = useCallback(() => setRevealed(true), []);
  const revealWith = useCallback((result: AutoResult) => {
    setAuto(result);
    setRevealed(true);
  }, []);
  const reload = useCallback(() => {
    setError(null);
    setUnits(null);
    setAuto(null);
    setCounts(ZERO);
    setLastMissed(null);
    setTimeMs(0);
    requeued.current.clear();
    setAttempt((a) => a + 1);
  }, []);

  return useMemo(() => {
    const list = units ?? [];
    const status = error ? "error" : !units ? "loading" : index >= list.length ? "done" : "ready";
    const reviewed = counts.again + counts.hard + counts.good + counts.easy;
    return {
      status,
      error,
      units: list,
      index,
      current,
      upcoming: list.slice(index + 1, index + 3),
      revealed,
      reveal,
      auto,
      revealWith,
      grade,
      counts,
      reviewed,
      lastMissed,
      timeMs,
      reload,
    };
  }, [
    units,
    error,
    index,
    current,
    revealed,
    reveal,
    auto,
    revealWith,
    grade,
    counts,
    lastMissed,
    timeMs,
    reload,
  ]);
}
