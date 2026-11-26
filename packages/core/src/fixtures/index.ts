/** Valid example objects, one per type. Used by tests and the demo seed. */
import animation from "./valid/animation.json" with { type: "json" };
import deck from "./valid/deck.json" with { type: "json" };
import mindmap from "./valid/mindmap.json" with { type: "json" };
import quiz from "./valid/quiz.json" with { type: "json" };
import sheet from "./valid/sheet.json" with { type: "json" };
import vocab from "./valid/vocab.json" with { type: "json" };
import type { ObjectType } from "../object-types.js";

export const VALID_FIXTURES: Record<ObjectType, unknown> = {
  deck,
  vocab,
  mindmap,
  sheet,
  quiz,
  animation,
};

/** Deep copy, so tests can mutate freely. */
export function fixture(type: ObjectType): Record<string, unknown> {
  return structuredClone(VALID_FIXTURES[type]) as Record<string, unknown>;
}

/** A fixture as a create body: no `id`, `createdAt` or `updatedAt`. */
export function createInput(type: ObjectType): Record<string, unknown> {
  const body = fixture(type);
  delete body.id;
  delete body.createdAt;
  delete body.updatedAt;
  return body;
}
