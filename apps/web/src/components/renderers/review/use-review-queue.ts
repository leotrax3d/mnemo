import type { DueItem, Grade, LearningObject } from "@mnemo/core";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import type { ReviewBackend } from "../env";
import { unitFace, type UnitFace } from "./unit-face";

export interface QueueUnit extends DueItem {
  face: UnitFace;
  key: string;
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
  grade(g: Grade): void;
  counts: Record<Grade, number>;
  reviewed: number;
  reload(): void;
}

/**
 * One review session over an object's due queue. Grading moves on at once; the request runs in
 * the background. "Again" shows the unit once more at the end of the session.
 */
export function useReviewQueue(object: LearningObject, backend: ReviewBackend): ReviewQueue {
  const [units, setUnits] = useState<QueueUnit[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [index, setIndex] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [counts, setCounts] = useState<Record<Grade, number>>({
    again: 0,
    hard: 0,
    good: 0,
    easy: 0,
  });
  const [attempt, setAttempt] = useState(0);
  /** When the current card appeared (set when the queue loads and on every grade). */
  const shownAt = useRef(0);
  const requeued = useRef(new Set<string>());
  const { queue, grade: send } = backend;

  useEffect(() => {
    let cancelled = false;
    queue().then(
      (items) => {
        if (cancelled) return;
        const list = items.flatMap((u): QueueUnit[] => {
          const face = unitFace(object, u.itemId, u.direction);
          return face ? [{ ...u, face, key: `${u.itemId}:${u.direction}:0` }] : [];
        });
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
    // Load once per session (and on retry); later object edits don't reshuffle the queue.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt]);

  const current = units?.[index];

  const grade = useCallback(
    (g: Grade) => {
      if (!current || !units) return;
      const durationMs = Math.min(3_600_000, Date.now() - shownAt.current);
      send({ itemId: current.itemId, direction: current.direction, grade: g, durationMs }).catch(
        (e: unknown) => toast.error((e as Error).message),
      );
      setCounts((c) => ({ ...c, [g]: c[g] + 1 }));
      const base = `${current.itemId}:${current.direction}`;
      if (g === "again" && !requeued.current.has(base)) {
        requeued.current.add(base);
        setUnits([...units, { ...current, key: `${base}:1` }]);
      }
      setIndex((i) => i + 1);
      setRevealed(false);
      shownAt.current = Date.now();
    },
    [current, units, send],
  );

  const reveal = useCallback(() => setRevealed(true), []);
  const reload = useCallback(() => {
    setError(null);
    setUnits(null);
    setCounts({ again: 0, hard: 0, good: 0, easy: 0 });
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
      grade,
      counts,
      reviewed,
      reload,
    };
  }, [units, error, index, current, revealed, reveal, grade, counts, reload]);
}
