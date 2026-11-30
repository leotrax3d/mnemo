/** Gallery fixtures for the reference learning-mode plugins (rendered through the host plugin renderer). */
import type {
  PluginCreateElement,
  PluginDefinition,
  PluginObject,
  PluginViewNode,
} from "@mnemo/core";
import conceptSort from "../../../../packages/concept-sort-plugin/src/plugin";
import conceptSortExample from "../../../../packages/concept-sort-plugin/examples/create-from-cell-notes.json";
import fadeText from "../../../../packages/fade-text-plugin/src/plugin";
import fadeTextExample from "../../../../packages/fade-text-plugin/examples/create-from-passage.json";
import memoryPalace from "../../../../packages/memory-palace-plugin/src/plugin";
import memoryPalaceExample from "../../../../packages/memory-palace-plugin/examples/create-planets.json";
import sentenceBuilder from "../../../../packages/sentence-builder-plugin/src/plugin";
import sentenceBuilderExample from "../../../../packages/sentence-builder-plugin/examples/create-subject-verb.json";

export interface GalleryMode {
  /** Stable slug used for anchors and test IDs. */
  slug: string;
  label: string;
  plugin: PluginDefinition<unknown>;
  object: PluginObject;
  /** A graded action that shows the mode's feedback state. */
  attempt: { state: unknown; action: string; fields: Record<string, string> };
}

/** Parses the example through the plugin schema so defaults apply, as the create tool would. */
function objectOf(plugin: PluginDefinition<unknown>, type: string, example: { title: string }) {
  const { title, ...data } = example;
  const object: PluginObject = {
    id: `g-${type.split("/").at(-1) ?? type}`,
    type,
    title,
    data: plugin.schema.parse(data),
  };
  return object;
}

// The plugin definitions are typed by their own data; the gallery only passes their own examples.
const loose = (plugin: object) => plugin as PluginDefinition<unknown>;

export const GALLERY_MODES: GalleryMode[] = [
  {
    slug: "fade_text",
    label: "Progressive cloze",
    plugin: loose(fadeText),
    object: objectOf(loose(fadeText), "@mnemo/fade_text", fadeTextExample),
    attempt: {
      state: { pass: 1 },
      action: "grade",
      fields: { answer_light: "sunlight", answer_sugar: "fructose" },
    },
  },
  {
    slug: "sort_into",
    label: "Concept sorting",
    plugin: loose(conceptSort),
    object: objectOf(loose(conceptSort), "@mnemo/sort_into", conceptSortExample),
    attempt: {
      state: {
        assignments: { wall: "protect", chloro: "energy", membrane: "energy", mito: "energy" },
      },
      action: "check",
      fields: {},
    },
  },
  {
    slug: "sentence_builder",
    label: "Sentence builder",
    plugin: loose(sentenceBuilder),
    object: objectOf(loose(sentenceBuilder), "@mnemo/sentence_builder", sentenceBuilderExample),
    attempt: {
      state: { order: ["the-first", "cat", "see", "the-second", "dog", "period"] },
      action: "check",
      fields: {},
    },
  },
  {
    slug: "memory_palace",
    label: "Memory palace",
    plugin: loose(memoryPalace),
    object: objectOf(loose(memoryPalace), "@mnemo/memory_palace", memoryPalaceExample),
    attempt: { state: { index: 0 }, action: "check:mercury", fields: { answer: "Mars" } },
  },
];

export const createElement: PluginCreateElement = (type, props, ...children): PluginViewNode => ({
  type,
  props: props ?? {},
  children,
});

/** Runs one action like the server render route does, without persisting attempts. */
export function runMode(mode: GalleryMode, state: unknown, action?: string, fields = {}) {
  const next = action
    ? mode.plugin.action
      ? mode.plugin.action({ object: mode.object, state, action, fields })
      : state
    : state;
  return {
    state: next,
    tree: mode.plugin.renderer({ object: mode.object, state: next, createElement }),
  };
}
