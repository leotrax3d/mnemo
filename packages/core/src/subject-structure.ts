import { z } from "zod";
import { NotFoundError, ValidationError } from "./errors.js";
import { IdSchema } from "./schemas.js";

interface SubjectRef {
  kind: "subject";
  id: string;
}

interface SubjectGroup {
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
