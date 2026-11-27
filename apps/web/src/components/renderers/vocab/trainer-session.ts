import type { Direction, DueItem, Grade, Vocab, VocabEntry } from "@mnemo/core";
import type { MatchKind } from "@/lib/match";

export interface TrainerItem {
  key: string;
  itemId: string;
  direction: Direction;
  prompt: string;
  expected: string;
  /** Language of the expected answer (for article rules). */
  answerLang: string;
  /** Multiple-choice options (expected included), already shuffled. */
  options: string[];
}

export function shuffle<T>(list: readonly T[], random: () => number = Math.random): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}

const side = (e: VocabEntry, dir: Direction, which: "prompt" | "answer") =>
  (dir === "fwd") === (which === "prompt") ? e.term : e.translation;

/** Builds trainer items for queue units (or every unit for free practice). */
export function buildTrainerItems(
  vocab: Vocab,
  units: readonly Pick<DueItem, "itemId" | "direction">[],
  random: () => number = Math.random,
): TrainerItem[] {
  const byId = new Map(vocab.entries.map((e) => [e.id, e]));
  return units.flatMap((u, i): TrainerItem[] => {
    const e = byId.get(u.itemId);
    if (!e) return [];
    const expected = side(e, u.direction, "answer");
    const pool = [
      ...new Set(
        vocab.entries
          .filter((x) => x.id !== e.id)
          .map((x) => side(x, u.direction, "answer"))
          .filter((x) => x.toLowerCase() !== expected.toLowerCase()),
      ),
    ];
    const options = shuffle([expected, ...shuffle(pool, random).slice(0, 3)], random);
    return [
      {
        key: `${u.itemId}:${u.direction}:${i}`,
        itemId: e.id,
        direction: u.direction,
        prompt: side(e, u.direction, "prompt"),
        expected,
        answerLang: u.direction === "fwd" ? vocab.langTo : vocab.langFrom,
        options,
      },
    ];
  });
}

/** Typed answers: exact = Good, accents/one typo = Hard, wrong = Again. */
export function gradeForMatch(kind: MatchKind): Grade {
  if (kind === "exact") return "good";
  if (kind === "wrong") return "again";
  return "hard";
}
