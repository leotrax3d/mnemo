import { useCallback, useEffect, useRef, useState } from "react";
import type { QueueUnit, UnitTutor } from "./review-source";

export interface TutorState {
  unit: QueueUnit;
  answer: string | undefined;
  text: string;
  status: "loading" | "streaming" | "done" | "error";
  error: string | null;
}

export interface TutorControl {
  /** Null when no provider can answer (hide the button). */
  available: boolean;
  state: TutorState | null;
  ask(unit: QueueUnit, answer?: string): void;
  retry(): void;
  close(): void;
}

/** One tutor explanation at a time; a new question, close or unmount aborts the old one. */
export function useTutor(tutor: UnitTutor | null): TutorControl {
  const [state, setState] = useState<TutorState | null>(null);
  const abort = useRef<AbortController | null>(null);

  const run = useCallback(
    (unit: QueueUnit, answer: string | undefined) => {
      if (!tutor) return;
      abort.current?.abort();
      const ctl = new AbortController();
      abort.current = ctl;
      setState({ unit, answer, text: "", status: "loading", error: null });
      const live = (fn: (s: TutorState) => TutorState) =>
        setState((s) => (s && abort.current === ctl ? fn(s) : s));
      tutor(unit, answer, {
        signal: ctl.signal,
        onDelta: (d) => live((s) => ({ ...s, text: s.text + d, status: "streaming" })),
      }).then(
        () => live((s) => ({ ...s, status: "done" })),
        (e: unknown) => {
          if (ctl.signal.aborted) return;
          live((s) => ({ ...s, status: "error", error: (e as Error).message }));
        },
      );
    },
    [tutor],
  );

  const close = useCallback(() => {
    abort.current?.abort();
    abort.current = null;
    setState(null);
  }, []);

  useEffect(() => () => abort.current?.abort(), []);

  return {
    available: tutor !== null,
    state,
    ask: run,
    retry: () => state && run(state.unit, state.answer),
    close,
  };
}
