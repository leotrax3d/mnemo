/** Valid example objects, one per type. Used by tests and the demo seed. */
import animation from "./valid/animation.json" with { type: "json" };
import deck from "./valid/deck.json" with { type: "json" };
import imageOcclusion from "./valid/image_occlusion.json" with { type: "json" };
import mathGenerator from "./valid/math_generator.json" with { type: "json" };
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
  image_occlusion: imageOcclusion,
  math_generator: mathGenerator,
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

/** Image files referenced by fixtures (image_occlusion), in `fixtures/assets/`. */
export const FIXTURE_ASSETS = ["cell-demo.png"] as const;
/** `file:` URL of that folder (Node only; resolve a name with `new URL(name, FIXTURE_ASSET_DIR)`). */
export const FIXTURE_ASSET_DIR = new URL("./assets/", import.meta.url).href;
