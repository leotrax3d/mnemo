import { z } from "zod";

const id = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/);
const label = z.string().trim().min(1).max(160);
const category = z.strictObject({ id, label });
const item = z.strictObject({
  id,
  label,
  categoryId: id,
  explanation: z.string().trim().min(1).max(550),
});
const shape = { categories: z.array(category).min(2).max(10), items: z.array(item).min(2).max(40) };

export type ConceptSort = z.output<z.ZodObject<typeof shape>>;
export type Assignments = Record<string, string>;

function unique(rows: { id: string; label: string }[], collection: string, ctx: z.RefinementCtx) {
  const ids = new Set<string>();
  const labels = new Set<string>();
  rows.forEach(({ id, label }, index) => {
    if (ids.has(id))
      ctx.addIssue({
        code: "custom",
        path: [collection, index, "id"],
        message: "IDs must be unique",
      });
    const key = label.normalize("NFKC").toLowerCase();
    if (labels.has(key))
      ctx.addIssue({
        code: "custom",
        path: [collection, index, "label"],
        message: "Labels must be distinct",
      });
    ids.add(id);
    labels.add(key);
  });
  return ids;
}

function validateSort({ categories, items }: ConceptSort, ctx: z.RefinementCtx): void {
  const categoriesById = unique(categories, "categories", ctx);
  unique(items, "items", ctx);
  items.forEach(({ categoryId }, index) => {
    if (!categoriesById.has(categoryId))
      ctx.addIssue({
        code: "custom",
        path: ["items", index, "categoryId"],
        message: "Use an existing category ID",
      });
  });
}

const title = z.string().trim().min(1).max(200);
export const conceptSortSchema = z.strictObject(shape).superRefine(validateSort);
export const saveInput = z.strictObject({ ...shape, title }).superRefine(validateSort);
export const updateInput = z
  .strictObject({ ...shape, title, id: z.uuid() })
  .superRefine(validateSort);

export function lintConceptSort({ categories, items }: ConceptSort): string[] {
  const counts = categories.map(
    ({ id }) => items.filter(({ categoryId }) => categoryId === id).length,
  );
  return [
    ...(counts.includes(0) ? ["Include an item for each category."] : []),
    ...(items.length < 4 ? ["Use at least four items for meaningful practice."] : []),
  ];
}

export function checkedAssignments(data: ConceptSort, assignments: Assignments): Assignments {
  const categoryIds = new Set(data.categories.map(({ id }) => id));
  return Object.fromEntries(
    data.items.flatMap(({ id }) => {
      const destination = Object.hasOwn(assignments, id) ? assignments[id] : undefined;
      return destination && categoryIds.has(destination) ? [[id, destination]] : [];
    }),
  );
}

export function gradeSort(data: ConceptSort, assignments: Assignments) {
  const valid = checkedAssignments(data, assignments);
  return data.items.map((item) => {
    const assigned = Object.hasOwn(valid, item.id) ? valid[item.id] : undefined;
    return { ...item, assigned, correct: assigned === item.categoryId };
  });
}
