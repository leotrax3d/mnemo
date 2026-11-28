import { z } from "zod";
import { NotFoundError, ValidationError } from "./errors.js";
import { IdSchema, WorkspaceSchema } from "./schemas.js";

interface SubjectRef {
  kind: "subject";
  id: string;
}

export interface SubjectGroup {
  kind: "group";
  id: string;
  name: string;
  children: StructureEntry[];
}

export type StructureEntry = SubjectGroup | SubjectRef;

export interface SubjectStructure {
  schemaVersion: 1;
  groups: SubjectGroup[];
}

const groupName = z.string().trim().min(1).max(80);
export const SubjectIconSchema = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/);
export const SubjectMetadataSchema = WorkspaceSchema.extend({
  schemaVersion: z.literal(2),
  groupId: IdSchema,
  icon: SubjectIconSchema,
}).passthrough();
export type SubjectMetadata = z.output<typeof SubjectMetadataSchema>;

export interface SubjectDto {
  id: string;
  slug: string;
  name: SubjectMetadata["name"];
  color: SubjectMetadata["color"];
  createdAt: SubjectMetadata["createdAt"];
  groupId: string;
  icon: string;
}
const maxDepth = 16;
const maxEntries = 10_000;
const subjectRef = z.object({ kind: z.literal("subject"), id: IdSchema }).passthrough();
const structureEntry = z.union([
  z.lazy(() => subjectGroup),
  subjectRef,
]) as z.ZodType<StructureEntry>;
const subjectGroup: z.ZodType<SubjectGroup> = z
  .object({
    kind: z.literal("group"),
    id: IdSchema,
    name: groupName,
    children: z.array(structureEntry),
  })
  .passthrough();
const structure = z
  .object({ schemaVersion: z.literal(1), groups: z.array(subjectGroup) })
  .passthrough();

export function emptySubjectStructure(): SubjectStructure {
  return { schemaVersion: 1, groups: [] };
}

export function parseSubjectStructure(raw: unknown): SubjectStructure {
  if (raw && typeof raw === "object" && "groups" in raw && Array.isArray(raw.groups)) {
    // Check size and depth before calling the recursive schema on disk or REST input.
    let count = 0;
    const stack: { entries: unknown[]; depth: number }[] = [{ entries: raw.groups, depth: 1 }];
    for (let batch = stack.pop(); batch; batch = stack.pop()) {
      if (batch.depth > maxDepth || (count += batch.entries.length) > maxEntries)
        throw new ValidationError("Subject structure is too large or deeply nested");
      for (const entry of batch.entries) {
        if (
          entry &&
          typeof entry === "object" &&
          "children" in entry &&
          Array.isArray(entry.children)
        )
          stack.push({ entries: entry.children, depth: batch.depth + 1 });
      }
    }
  }
  const parsed = structure.parse(raw);
  const seen = new Set<string>();
  visit(parsed.groups);
  return parsed;

  function visit(entries: StructureEntry[]): void {
    for (const entry of entries) {
      if (seen.has(entry.id))
        throw new ValidationError(`Duplicate subject structure ID "${entry.id}"`);
      seen.add(entry.id);
      if (entry.kind === "group") visit(entry.children);
    }
  }
}

interface Located {
  entry: StructureEntry;
  siblings: StructureEntry[];
  index: number;
}

function locate(entries: StructureEntry[], id: string): Located | undefined {
  for (const [index, entry] of entries.entries()) {
    if (entry.id === id) return { entry, siblings: entries, index };
    if (entry.kind === "group") {
      const nested = locate(entry.children, id);
      if (nested) return nested;
    }
  }
  return undefined;
}

export function findSubjectGroup(
  structure: SubjectStructure,
  id: string,
): SubjectGroup | undefined {
  const match = locate(structure.groups, id)?.entry;
  return match?.kind === "group" ? match : undefined;
}

export function subjectParentId(structure: SubjectStructure, id: string): string | undefined {
  for (const group of structure.groups) {
    const children = [...group.children];
    if (children.some((child) => child.kind === "subject" && child.id === id)) return group.id;
    const nested = children.filter((child): child is SubjectGroup => child.kind === "group");
    const parent = subjectParentId({ schemaVersion: 1, groups: nested }, id);
    if (parent) return parent;
  }
  return undefined;
}

export function appendSubjectGroup(
  current: SubjectStructure,
  group: { id: string; name: string },
  parentId?: string,
): SubjectStructure {
  const next = structuredClone(current);
  const relation: SubjectGroup = { ...group, kind: "group", children: [] };
  if (parentId === undefined) next.groups.push(relation);
  else {
    const parent = findSubjectGroup(next, parentId);
    if (!parent) throw new NotFoundError("Destination group not found");
    parent.children.push(relation);
  }
  return parseSubjectStructure(next);
}

export function appendSubject(
  current: SubjectStructure,
  id: string,
  parentId: string,
): SubjectStructure {
  const next = structuredClone(current);
  const parent = findSubjectGroup(next, parentId);
  if (!parent) throw new NotFoundError("Destination group not found");
  parent.children.push({ kind: "subject", id });
  return parseSubjectStructure(next);
}

export function renameSubjectGroup(
  current: SubjectStructure,
  id: string,
  name: string,
): SubjectStructure {
  const next = structuredClone(current);
  const group = findSubjectGroup(next, id);
  if (!group) throw new NotFoundError("Group not found");
  group.name = name;
  return parseSubjectStructure(next);
}

export function removeStructureEntry(
  current: SubjectStructure,
  id: string,
  kind: StructureEntry["kind"],
): SubjectStructure {
  const next = structuredClone(current);
  const result = locate(next.groups, id);
  if (!result || result.entry.kind !== kind) throw new NotFoundError("Subject or group not found");
  if (result.entry.kind === "group" && result.entry.children.length)
    throw new ValidationError("Move subjects and subgroups before deleting this group");
  result.siblings.splice(result.index, 1);
  return parseSubjectStructure(next);
}

/** Moves a group or subject to its final index in the destination after removal. */
export function moveStructureEntry(
  current: SubjectStructure,
  id: string,
  parentId: string | null,
  index: number,
): SubjectStructure {
  const next = structuredClone(current);
  const source = locate(next.groups, id);
  if (!source) throw new NotFoundError("Group or subject not found");
  const parent = parentId === null ? null : locate(next.groups, parentId)?.entry;
  if (parentId !== null && parent?.kind !== "group")
    throw new NotFoundError("Destination group not found");
  if (parent === null && source.entry.kind === "subject")
    throw new ValidationError("A subject must belong to a group");
  if (
    source.entry.kind === "group" &&
    parentId !== null &&
    (source.entry.id === parentId || locate(source.entry.children, parentId))
  )
    throw new ValidationError("A group cannot be moved into itself or its descendants");

  source.siblings.splice(source.index, 1);
  const target = parent?.kind === "group" ? parent.children : next.groups;
  if (!Number.isInteger(index) || index < 0 || index > target.length)
    throw new ValidationError("Invalid position in destination group");
  target.splice(index, 0, source.entry);
  return parseSubjectStructure(next);
}
