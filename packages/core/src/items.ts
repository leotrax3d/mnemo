import { z } from "zod";
import { EdgeStyleSchema, NodeStyleSchema } from "./styles.js";
import { NotFoundError, ValidationError, parseOrThrow } from "./errors.js";
import { newId } from "./ids.js";
import {
  AnimationStepBaseSchema,
  AnimationStepSchema,
  DeckCardBaseSchema,
  MathTemplateBaseSchema,
  MathTemplateSchema,
  OcclusionMaskBaseSchema,
  OcclusionMaskSchema,
  DeckCardSchema,
  IdSchema,
  LearningObjectSchema,
  MindmapNodeSchema,
  PaletteHueSchema,
  QuizQuestionBaseSchema,
  QuizQuestionSchema,
  SheetSectionBaseSchema,
  SheetSectionSchema,
  VocabEntryBaseSchema,
  VocabEntrySchema,
  walkMindmap,
  type LearningObject,
  type MindmapNode,
} from "./schemas.js";
import type { ObjectType } from "./object-types.js";

/** Which array holds the items of each list-shaped type. Mindmap items are tree nodes. */
export const ITEM_FIELDS = {
  deck: "cards",
  vocab: "entries",
  sheet: "sections",
  quiz: "questions",
  animation: "steps",
  image_occlusion: "masks",
  math_generator: "templates",
} as const satisfies Partial<Record<ObjectType, string>>;

type ListType = keyof typeof ITEM_FIELDS;

const ITEM_PATCH_SCHEMAS = {
  deck: DeckCardBaseSchema.partial().required({ id: true }),
  vocab: VocabEntryBaseSchema.partial().required({ id: true }),
  sheet: SheetSectionBaseSchema.partial().required({ id: true }),
  quiz: QuizQuestionBaseSchema.partial().required({ id: true }),
  animation: AnimationStepBaseSchema.partial().required({ id: true }),
  image_occlusion: OcclusionMaskBaseSchema.partial().required({ id: true }),
  math_generator: MathTemplateBaseSchema.partial().required({ id: true }),
} as const;

/** Full item schemas: new items are checked one by one so errors say `items[i].field`. */
const ITEM_SCHEMAS = {
  deck: DeckCardSchema,
  vocab: VocabEntrySchema,
  sheet: SheetSectionSchema,
  quiz: QuizQuestionSchema,
  animation: AnimationStepSchema,
  image_occlusion: OcclusionMaskSchema,
  math_generator: MathTemplateSchema,
} as const;

const MindmapAddSchema = z.object({ parentId: IdSchema }).loose();
const MindmapPatchSchema = z.strictObject({
  id: IdSchema,
  label: z.string().optional(),
  note: z.string().optional(),
  color: PaletteHueSchema.nullable().optional(),
  style: NodeStyleSchema.nullable().optional(),
  edgeStyle: EdgeStyleSchema.nullable().optional(),
});

function isListType(type: ObjectType): type is ListType {
  return type in ITEM_FIELDS;
}

function listOf(obj: LearningObject): { id: string }[] {
  if (!isListType(obj.type)) return [];
  return (obj as unknown as Record<string, { id: string }[]>)[ITEM_FIELDS[obj.type]] ?? [];
}

/** Items by id. Mind-map nodes are listed without their children, so a diff stays per node. */
export function itemsById(obj: LearningObject): Map<string, Record<string, unknown>> {
  const items = new Map<string, Record<string, unknown>>();
  if (obj.type === "mindmap") {
    walkMindmap(obj.root, ({ children: _children, ...node }) => items.set(node.id, node));
    return items;
  }
  for (const item of listOf(obj)) items.set(item.id, item as Record<string, unknown>);
  return items;
}

/** Number of items: cards, entries, sections, questions, steps, or mind-map nodes. */
export function itemCount(obj: LearningObject): number {
  if (obj.type === "mindmap") {
    let n = 0;
    walkMindmap(obj.root, () => n++);
    return n;
  }
  return listOf(obj).length;
}

/** Recursively give every mind-map node without an id a fresh one. */
function fillNodeIds(node: Record<string, unknown>): Record<string, unknown> {
  const children = Array.isArray(node.children) ? node.children : [];
  return {
    ...node,
    id: node.id ?? newId(),
    children: children.map((c: unknown) =>
      c && typeof c === "object" ? fillNodeIds(c as Record<string, unknown>) : c,
    ),
  };
}

/** Fills missing item IDs (and mind-map node IDs) in raw input. Does not validate. */
export function fillItemIds(
  type: ObjectType,
  raw: Record<string, unknown>,
): Record<string, unknown> {
  if (type === "mindmap") {
    return raw.root && typeof raw.root === "object"
      ? { ...raw, root: fillNodeIds(raw.root as Record<string, unknown>) }
      : raw;
  }
  const field = ITEM_FIELDS[type as ListType];
  const list = raw[field];
  if (!Array.isArray(list)) return raw;
  return {
    ...raw,
    [field]: list.map((item: unknown) =>
      item && typeof item === "object" && !("id" in item) ? { id: newId(), ...item } : item,
    ),
  };
}

function revalidate(obj: unknown, now: Date): LearningObject {
  return parseOrThrow(LearningObjectSchema, { ...(obj as object), updatedAt: now.toISOString() });
}

function cloneTree(node: MindmapNode): MindmapNode {
  return structuredClone(node);
}

function findNode(
  root: MindmapNode,
  id: string,
): { node: MindmapNode; parent: MindmapNode | null } | null {
  if (root.id === id) return { node: root, parent: null };
  for (const child of root.children) {
    const hit = findNode(child, id);
    if (hit) return hit.parent ? hit : { node: hit.node, parent: root };
  }
  return null;
}

export interface ItemOpResult {
  object: LearningObject;
  /** IDs of the affected items, in input order. */
  ids: string[];
}

/**
 * Appends items (or inserts at `position`). Missing IDs are generated. For mind maps each item
 * is a node with a `parentId`. Returns the fully validated object.
 */
export function addItems(
  obj: LearningObject,
  items: readonly unknown[],
  now: Date,
  position?: number,
): ItemOpResult {
  if (obj.type === "mindmap") {
    const root = cloneTree(obj.root);
    const ids: string[] = [];
    items.forEach((raw, i) => {
      const { parentId, ...rest } = parseOrThrow(MindmapAddSchema, raw, `items[${i}]`);
      const hit = findNode(root, parentId);
      if (!hit) throw new NotFoundError(`items[${i}].parentId: node "${parentId}" not found`);
      const node = parseOrThrow(MindmapNodeSchema, fillNodeIds(rest), `items[${i}]`);
      hit.node.children.push(node);
      ids.push(node.id);
    });
    return { object: revalidate({ ...obj, root }, now), ids };
  }
  const field = ITEM_FIELDS[obj.type];
  const filled = fillItemIds(obj.type, { [field]: items })[field] as { id: string }[];
  const schema: z.ZodType = ITEM_SCHEMAS[obj.type];
  filled.forEach((item, i) => parseOrThrow(schema, item, `items[${i}]`));
  const existing = listOf(obj);
  const at =
    position === undefined ? existing.length : Math.max(0, Math.min(position, existing.length));
  const next = [...existing.slice(0, at), ...filled, ...existing.slice(at)];
  const ids = filled.map((item) => item.id);
  return { object: revalidate({ ...obj, [field]: next }, now), ids };
}

/** Shallow-merges each patch into the item with the same id. */
export function updateItems(
  obj: LearningObject,
  patches: readonly unknown[],
  now: Date,
): ItemOpResult {
  if (obj.type === "mindmap") {
    const root = cloneTree(obj.root);
    const ids = patches.map((raw, i) => {
      const patch = parseOrThrow(MindmapPatchSchema, raw, `items[${i}]`);
      const hit = findNode(root, patch.id);
      if (!hit) throw new NotFoundError(`items[${i}].id: node "${patch.id}" not found`);
      if (patch.label !== undefined) hit.node.label = patch.label;
      if (patch.note !== undefined) hit.node.note = patch.note || undefined;
      if (patch.color !== undefined) hit.node.color = patch.color ?? undefined;
      if (patch.style !== undefined) hit.node.style = patch.style ?? undefined;
      if (patch.edgeStyle !== undefined) hit.node.edgeStyle = patch.edgeStyle ?? undefined;
      return patch.id;
    });
    return { object: revalidate({ ...obj, root }, now), ids };
  }
  const field = ITEM_FIELDS[obj.type];
  const schema = ITEM_PATCH_SCHEMAS[obj.type];
  const next = listOf(obj).map((item) => ({ ...item }));
  const index = new Map(next.map((item, i) => [item.id, i]));
  const ids = patches.map((raw, i) => {
    const patch = parseOrThrow(schema, raw, `items[${i}]`) as { id: string };
    const at = index.get(patch.id);
    if (at === undefined) throw new NotFoundError(`items[${i}].id: item "${patch.id}" not found`);
    next[at] = { ...next[at], ...(raw as object), id: patch.id };
    return patch.id;
  });
  return { object: revalidate({ ...obj, [field]: next }, now), ids };
}

/** Removes items by id. For mind maps the whole subtree goes; the root can't be removed. */
export function removeItems(obj: LearningObject, ids: readonly string[], now: Date): ItemOpResult {
  if (obj.type === "mindmap") {
    const root = cloneTree(obj.root);
    ids.forEach((id, i) => {
      if (id === root.id) throw new ValidationError(`ids[${i}]: the root node can't be removed`);
      const hit = findNode(root, id);
      if (!hit?.parent) throw new NotFoundError(`ids[${i}]: node "${id}" not found`);
      hit.parent.children = hit.parent.children.filter((c) => c.id !== id);
    });
    return { object: revalidate({ ...obj, root }, now), ids: [...ids] };
  }
  const field = ITEM_FIELDS[obj.type];
  const existing = listOf(obj);
  const present = new Set(existing.map((item) => item.id));
  ids.forEach((id, i) => {
    if (!present.has(id)) throw new NotFoundError(`ids[${i}]: item "${id}" not found`);
  });
  const drop = new Set(ids);
  const next = existing.filter((item) => !drop.has(item.id));
  return { object: revalidate({ ...obj, [field]: next }, now), ids: [...ids] };
}

function contains(node: MindmapNode, id: string): boolean {
  return node.id === id || node.children.some((c) => contains(c, id));
}

/** Moves a mind-map node (with its subtree) under `parentId`, at `position` or last. */
export function moveMindmapNode(
  obj: LearningObject,
  nodeId: string,
  parentId: string,
  now: Date,
  position?: number,
): ItemOpResult {
  if (obj.type !== "mindmap") throw new ValidationError(`id: a ${obj.type} has no nodes`);
  const root = cloneTree(obj.root);
  if (nodeId === root.id) throw new ValidationError("nodeId: the root node can't be moved");
  const hit = findNode(root, nodeId);
  if (!hit?.parent) throw new NotFoundError(`nodeId: node "${nodeId}" not found`);
  const target = findNode(root, parentId);
  if (!target) throw new NotFoundError(`parentId: node "${parentId}" not found`);
  if (contains(hit.node, parentId)) {
    throw new ValidationError("parentId: can't move a node into its own subtree");
  }
  hit.parent.children = hit.parent.children.filter((c) => c.id !== nodeId);
  const kids = target.node.children;
  const at = position === undefined ? kids.length : Math.max(0, Math.min(position, kids.length));
  kids.splice(at, 0, hit.node);
  return { object: revalidate({ ...obj, root }, now), ids: [nodeId] };
}

/** One mind-map node edit: rename (label/note) and/or move (parentId, position). */
export interface MindmapNodeEdit {
  nodeId: string;
  label?: string | undefined;
  note?: string | undefined;
  parentId?: string | undefined;
  position?: number | undefined;
}

/** Applies a rename and/or move of one mind-map node. Shared by the server and the MCP tool. */
export function editMindmapNode(
  obj: LearningObject,
  { nodeId, label, note, parentId, position }: MindmapNodeEdit,
  now: Date,
): ItemOpResult {
  if (obj.type !== "mindmap") throw new ValidationError(`id: a ${obj.type} has no nodes`);
  if (label === undefined && note === undefined && parentId === undefined)
    throw new ValidationError(
      'nothing to change. Expected: {"label":"New"} or {"parentId":"<nodeId>"}',
    );
  let next: LearningObject = obj;
  if (parentId !== undefined) next = moveMindmapNode(next, nodeId, parentId, now, position).object;
  if (label !== undefined || note !== undefined) {
    const patch: Record<string, unknown> = { id: nodeId };
    if (label !== undefined) patch.label = label;
    if (note !== undefined) patch.note = note;
    next = updateItems(next, [patch], now).object;
  }
  return { object: next, ids: [nodeId] };
}

/** Label of a mind-map node's parent, or undefined for the root or a missing node. */
export function mindmapParentLabel(obj: LearningObject, nodeId: string): string | undefined {
  if (obj.type !== "mindmap") return undefined;
  return findNode(obj.root, nodeId)?.parent?.label;
}
