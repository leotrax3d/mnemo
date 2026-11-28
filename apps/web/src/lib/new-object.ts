import type { ObjectType } from "@mnemo/core";
import type { AssetInfo } from "./assets";

/** Types a user can start empty from the UI (vocab needs languages, occlusion an image). */
export const CREATABLE_TYPES = [
  "deck",
  "vocab",
  "mindmap",
  "sheet",
  "quiz",
  "animation",
  "image_occlusion",
  "math_generator",
] as const satisfies readonly ObjectType[];

export interface NewObjectInput {
  type: ObjectType;
  title: string;
  langFrom?: string;
  langTo?: string;
  image?: AssetInfo & { alt?: string };
}

/** Create body for an empty object of `type`. Throws when a required part is missing. */
export function emptyObjectBody(input: NewObjectInput): Record<string, unknown> {
  const title = input.title.trim();
  if (!title) throw new Error("title: required");
  const base = { type: input.type, title };
  switch (input.type) {
    case "deck":
      return { ...base, cards: [] };
    case "vocab":
      return {
        ...base,
        langFrom: input.langFrom?.trim() || "en",
        langTo: input.langTo?.trim() || "en",
        entries: [],
      };
    case "mindmap":
      return { ...base, root: { label: title, children: [] } };
    case "sheet":
      return { ...base, sections: [] };
    case "quiz":
      return { ...base, questions: [] };
    case "animation":
      return { ...base, kind: "steps", steps: [] };
    case "math_generator":
      return { ...base, templates: [] };
    case "image_occlusion": {
      if (!input.image) throw new Error("image: add an image first");
      const { asset, width, height, alt } = input.image;
      return {
        ...base,
        image: {
          asset,
          ...(width ? { width } : {}),
          ...(height ? { height } : {}),
          ...(alt ? { alt } : {}),
        },
        mode: "hide_one",
        masks: [],
      };
    }
  }
}
