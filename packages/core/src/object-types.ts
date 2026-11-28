/** Learning object types Mnemo can render. Schemas live in schemas.ts. */
export const OBJECT_TYPES = [
  "deck",
  "vocab",
  "mindmap",
  "sheet",
  "quiz",
  "animation",
  "image_occlusion",
  "math_generator",
] as const;

export type ObjectType = (typeof OBJECT_TYPES)[number];

export function isObjectType(value: unknown): value is ObjectType {
  return typeof value === "string" && (OBJECT_TYPES as readonly string[]).includes(value);
}
