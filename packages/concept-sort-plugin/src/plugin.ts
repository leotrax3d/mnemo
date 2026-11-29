import type { PluginApi, PluginDefinition } from "@mnemo/core";
import { z } from "zod";
import {
  checkedAssignments,
  conceptSortSchema,
  gradeSort,
  lintConceptSort,
  saveInput,
  updateInput,
  type Assignments,
  type ConceptSort,
} from "./concept-sort.js";

const stateSchema = z.strictObject({
  assignments: z.record(z.string().max(64), z.string().max(64)),
  selected: z.string().max(64).optional(),
  checked: z.boolean().optional(),
});
type State = z.output<typeof stateSchema>;
const initial: State = { assignments: {} };

function stateFor(data: ConceptSort, value: unknown): State {
  const parsed = stateSchema.safeParse(value);
  if (!parsed.success) return initial;
  const assignments = checkedAssignments(data, parsed.data.assignments);
  return {
    assignments,
    selected: data.items.some(({ id }) => id === parsed.data.selected)
      ? parsed.data.selected
      : undefined,
    checked: parsed.data.checked && Object.keys(assignments).length === data.items.length,
  };
}

function assignedTo(assignments: Assignments, id: string): string | undefined {
  return Object.hasOwn(assignments, id) ? assignments[id] : undefined;
}

const plugin = {
  schema: conceptSortSchema,
  tools: {
    create: {
      description: "Create a practice activity that sorts concept labels into named categories.",
      input: saveInput,
      run: ({ title, ...data }: z.output<typeof saveInput>, api: PluginApi<ConceptSort>) => {
        const { id } = api.storage.save({ title, data });
        return { id, count: data.items.length, lint: lintConceptSort(data) };
      },
    },
    update: {
      description: "Replace a concept sorting activity by ID. Keep unchanged item IDs for review.",
      input: updateInput,
      run: ({ id, title, ...data }: z.output<typeof updateInput>, api: PluginApi<ConceptSort>) => {
        api.storage.save({ id, title, data });
        return { id, count: data.items.length, lint: lintConceptSort(data) };
      },
    },
    get: {
      description: "Read a concept sorting activity before editing it.",
      input: z.strictObject({ id: z.uuid() }),
      run: ({ id }: { id: string }, api: PluginApi<ConceptSort>) => api.storage.get(id) ?? null,
    },
    list: {
      description: "List concept sorting activities in this workspace.",
      input: z.strictObject({}),
      run: (_input: unknown, api: PluginApi<ConceptSort>) =>
        api.storage.list().map(({ id, title, data }) => ({ id, title, count: data.items.length })),
    },
  },
  renderer({ object: { data }, state, createElement: h }) {
    const { assignments, selected, checked } = stateFor(data, state);
    const labelFor = (id: string) =>
      data.categories.find((category) => category.id === id)?.label ?? "";
    if (checked) {
      const grades = gradeSort(data, assignments);
      return h(
        "section",
        null,
        h(
          "h3",
          null,
          `${grades.filter(({ correct }) => correct).length} of ${data.items.length} correct`,
        ),
        h(
          "ol",
          null,
          ...grades.map(({ label, categoryId, explanation, correct }) =>
            h(
              "li",
              null,
              h("strong", null, label),
              h(
                "p",
                null,
                correct ? `Correct: ${labelFor(categoryId)}` : `Expected: ${labelFor(categoryId)}`,
              ),
              h("p", null, explanation),
            ),
          ),
        ),
        h("button", { action: "restart" }, "Sort again"),
      );
    }
    const buckets = [{ label: "Unsorted", id: "" }, ...data.categories];
    return h(
      "section",
      null,
      h("p", null, "Drag an item to a category, or select the item and choose its destination."),
      ...buckets.map((bucket) =>
        h(
          "section",
          { dropAction: `drop:${bucket.id}` },
          h("h3", null, bucket.label),
          selected
            ? h("button", { action: `place:${bucket.id}` }, `Move selected item to ${bucket.label}`)
            : null,
          h(
            "div",
            { layout: "row" },
            ...data.items.flatMap((item, index) => {
              if ((assignedTo(assignments, item.id) ?? "") !== bucket.id) return [];
              return [
                h(
                  "button",
                  { action: `select:${item.id}`, dragIndex: index },
                  selected === item.id ? `Selected: ${item.label}` : `Select ${item.label}`,
                ),
              ];
            }),
          ),
        ),
      ),
      Object.keys(assignments).length === data.items.length
        ? h("button", { action: "check" }, "Check categories")
        : h("p", null, `${Object.keys(assignments).length} of ${data.items.length} items placed`),
    );
  },
  action({ object: { data }, state, action, fields, recordAttempt }) {
    const current = stateFor(data, state);
    if (action === "restart") return initial;
    if (current.checked) return current;
    if (action === "check") {
      const checked = Object.keys(current.assignments).length === data.items.length;
      if (checked)
        recordAttempt?.({
          items: gradeSort(data, current.assignments).map(({ id, correct }) => ({ id, correct })),
        });
      return { ...current, checked };
    }

    const split = /^(select|place|drop):([a-zA-Z0-9_-]{0,64})$/.exec(action);
    if (!split) return current;
    const [, kind, value = ""] = split;
    if (kind === "select")
      return data.items.some(({ id }) => id === value)
        ? { ...current, selected: current.selected === value ? undefined : value }
        : current;
    if (value && !data.categories.some(({ id }) => id === value)) return current;
    const from = fields.from ?? "";
    const itemId =
      kind === "place"
        ? current.selected
        : /^\d{1,2}$/.test(from)
          ? data.items[Number(from)]?.id
          : undefined;
    if (!itemId) return current;

    const assignments = { ...current.assignments, [itemId]: value };
    return { assignments: checkedAssignments(data, assignments) };
  },
  review: ({ data }) =>
    data.items.map(({ id, label, categoryId }) => ({
      id,
      prompt: `Which category fits ${label}?`,
      answer: data.categories.find((category) => category.id === categoryId)?.label ?? categoryId,
    })),
} satisfies PluginDefinition<ConceptSort>;

export default plugin;
