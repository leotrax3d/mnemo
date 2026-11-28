import {
  createScheduler,
  isDue,
  reviewUnits,
  type DueItem,
  type LearningObject,
  type SrsState,
  type UnitState,
} from "@mnemo/core";
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import type { AgentRequest, RendererEnv, TutorFn } from "@/components/renderers/env";
import { applyOps, withIds } from "@/lib/item-ops";

const scheduler = createScheduler({ enableFuzz: false });

const CANNED_TUTOR =
  "This card tests the core idea, not the wording: recall *why* the answer holds, then the term follows. " +
  "Link it to one example you already know.\n\nWhich detail of the answer would you explain to a friend first?";

/** Offline tutor for the gallery: streams a canned answer word by word. */
export const localTutor: TutorFn = async (_input, { signal, onDelta }) => {
  for (const word of CANNED_TUTOR.split(/(?<= )/)) {
    if (signal.aborted) return;
    await new Promise((r) => setTimeout(r, 15));
    onDelta(word);
  }
};

/**
 * In-memory renderer env (dev gallery, tests): item patches run the core operations on local
 * state and reviews use a local FSRS scheduler. Nothing reaches the server.
 */
export function useLocalEnv<T extends LearningObject>(
  initial: T,
  opts: { onAsk?: (req: AgentRequest) => void } = {},
): { object: T; env: RendererEnv } {
  const [object, setObject] = useState<T>(initial);
  // Latest object for patches made in quick succession (kept in sync by `run`).
  const ref = useRef<LearningObject>(initial);
  const [srs, setSrs] = useState<Record<string, SrsState>>({});
  const onAsk = opts.onAsk;

  const env = useMemo<RendererEnv>(() => {
    const run = (fn: (o: LearningObject) => { object: LearningObject; ids: string[] }) => {
      try {
        const res = fn(ref.current);
        ref.current = res.object;
        setObject(res.object as T);
        return res.ids;
      } catch (e) {
        toast.error((e as Error).message);
        throw e;
      }
    };
    const states: UnitState[] = Object.entries(srs).map(([key, s]) => {
      const [itemId = "", direction = "fwd"] = key.split(":");
      return { itemId, direction: direction as UnitState["direction"], due: s.due, phase: s.phase };
    });
    return {
      patch: {
        add: async (items, position) => run((o) => applyOps.add(o, withIds(items), position)),
        update: async (items) => void run((o) => applyOps.update(o, items)),
        remove: async (ids) => void run((o) => applyOps.remove(o, ids)),
      },
      async patchObject(fields) {
        run((o) => ({ object: { ...o, ...fields } as LearningObject, ids: [] }));
      },
      review: {
        tutor: localTutor,
        states,
        async queue() {
          const now = new Date();
          const units = reviewUnits(ref.current).map((u) => ({
            ...u,
            s: srs[`${u.itemId}:${u.direction}`],
          }));
          const due: DueItem[] = units
            .filter((u) => u.s && isDue(u.s, now))
            .map((u) => ({
              objectId: ref.current.id,
              itemId: u.itemId,
              direction: u.direction,
              isNew: false,
              due: u.s?.due ?? "",
            }));
          const fresh: DueItem[] = units
            .filter((u) => !u.s)
            .slice(0, 20)
            .map((u) => ({
              objectId: ref.current.id,
              itemId: u.itemId,
              direction: u.direction,
              isNew: true,
              due: now.toISOString(),
            }));
          return [...due, ...fresh];
        },
        async grade({ itemId, direction, grade }) {
          const key = `${itemId}:${direction}`;
          const now = new Date();
          setSrs((prev) => ({
            ...prev,
            [key]: scheduler.grade(prev[key] ?? scheduler.initial(now), grade, now).state,
          }));
        },
      },
      ask: onAsk
        ? async (req) => {
            onAsk(req);
            return true;
          }
        : null,
    };
  }, [srs, onAsk]);

  return { object, env };
}
