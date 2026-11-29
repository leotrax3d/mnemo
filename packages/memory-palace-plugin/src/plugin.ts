import type { PluginApi, PluginDefinition } from "@mnemo/core";
import { z } from "zod";
import {
  gradeRecall,
  lintPalace,
  palaceSchema,
  saveInput,
  updateInput,
  walkPalace,
  type MemoryPalace,
} from "./palace.js";

const strings = {
  empty: "Add a memory to a locus to start practicing.",
  input: "Your answer",
  required: "Enter an answer or reveal the memory.",
  check: "Check answer",
  reveal: "Reveal memory",
  memory: "Memory image",
  answer: "Answer",
  correct: "Correct",
  incorrect: "Needs practice",
  next: "Next locus",
  finish: "Finish walk",
  complete: "Walk complete",
  restart: "Walk again",
};

const stateSchema = z.strictObject({
  index: z.number().int().min(0),
  result: z.enum(["correct", "incorrect", "revealed", "blank"]).optional(),
});
const start = { index: 0 };
function stateFor(state: unknown, stopCount: number): z.output<typeof stateSchema> {
  const parsed = stateSchema.safeParse(state);
  return parsed.success && parsed.data.index <= stopCount ? parsed.data : start;
}

const plugin = {
  schema: palaceSchema,
  tools: {
    create: {
      description:
        "Create a memory palace from familiar rooms, ordered loci, and vivid fact placements.",
      input: saveInput,
      run: ({ title, ...data }: z.output<typeof saveInput>, api: PluginApi<MemoryPalace>) => {
        const { id } = api.storage.save({ title, data });
        return { id, count: data.placements.length, lint: lintPalace(data) };
      },
    },
    update: {
      description:
        "Replace a memory palace by ID. Preserve IDs for unchanged rooms, loci, and items.",
      input: updateInput,
      run: ({ id, title, ...data }: z.output<typeof updateInput>, api: PluginApi<MemoryPalace>) => {
        api.storage.save({ id, title, data });
        return { id, count: data.placements.length, lint: lintPalace(data) };
      },
    },
    get: {
      description: "Read a memory palace before editing its route or placements.",
      input: z.strictObject({ id: z.uuid() }),
      run: ({ id }: { id: string }, api: PluginApi<MemoryPalace>) => api.storage.get(id) ?? null,
    },
    list: {
      description: "List memory palaces in this subject.",
      input: z.strictObject({}),
      run: (_input: unknown, api: PluginApi<MemoryPalace>) =>
        api.storage
          .list()
          .map(({ id, title, data }) => ({ id, title, count: data.placements.length })),
    },
  },
  renderer({ object: { data }, state, createElement: h }) {
    const stops = walkPalace(data);
    if (stops.length === 0) return h("p", null, strings.empty);
    const { index, result } = stateFor(state, stops.length);
    const stop = stops[index];
    if (!stop)
      return h(
        "section",
        null,
        h("h3", null, strings.complete),
        h("button", { action: "restart" }, strings.restart),
      );

    const { room, locus, placement } = stop;
    const item = placement.itemId;
    const showMemory = result && result !== "blank";
    return h(
      "section",
      null,
      h("p", null, `${index + 1} of ${stops.length} · ${room}`),
      h("h3", null, locus),
      showMemory
        ? h(
            "section",
            null,
            result === "revealed" ? null : h("p", null, strings[result]),
            h("p", null, h("strong", null, strings.answer), " · ", placement.answer),
            h("p", null, h("strong", null, strings.memory), " · ", placement.image),
            h(
              "button",
              { action: `next:${item}` },
              index + 1 === stops.length ? strings.finish : strings.next,
            ),
          )
        : h(
            "section",
            null,
            result === "blank" ? h("p", null, strings.required) : null,
            h("label", null, strings.input, " ", h("input", { name: "answer" })),
            h(
              "div",
              { layout: "row" },
              h("button", { action: `check:${item}` }, strings.check),
              h("button", { action: `reveal:${item}` }, strings.reveal),
            ),
          ),
    );
  },
  action({ object: { data }, state, action, fields, recordAttempt }) {
    const stops = walkPalace(data);
    const current = stateFor(state, stops.length);
    const { index, result } = current;
    const stop = stops[index];
    if (!stop) return action === "restart" ? start : current;

    const { placement } = stop;
    const id = placement.itemId;
    if (result && result !== "blank")
      return action === `next:${id}` ? { index: index + 1 } : current;

    if (action === `reveal:${id}`) {
      recordAttempt?.({ items: [{ id, correct: false }] });
      return { index, result: "revealed" };
    }
    if (action !== `check:${id}`) return current;
    const answer = fields.answer?.trim();
    if (!answer) return { index, result: "blank" };

    const correct = gradeRecall(placement, answer);
    recordAttempt?.({ items: [{ id, correct }] });
    return { index, result: correct ? "correct" : "incorrect" };
  },
  review({ data }) {
    return walkPalace(data).map(({ room, locus, placement }) => ({
      id: placement.itemId,
      prompt: `${room} · ${locus}`,
      answer: placement.answer,
    }));
  },
} satisfies PluginDefinition<MemoryPalace>;

export default plugin;
