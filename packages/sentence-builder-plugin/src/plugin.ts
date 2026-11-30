import type { PluginApi, PluginDefinition } from "@mnemo/core";
import { z } from "zod";
import {
  gradeSentence,
  lintSentence,
  maxBankSize,
  saveInput,
  sentenceBuilderSchema,
  tokenId,
  updateInput,
  type SentenceBuilder,
} from "./sentence-builder.js";

const strings = {
  instructions:
    "Choose or drag tiles to build the sentence. Select a placed tile to move or remove it.",
  answer: "Your sentence",
  empty: "Your tiles will appear here.",
  bank: "Available tiles",
  end: "Drop at end",
  earlier: "Move earlier",
  later: "Move later",
  remove: "Return to tiles",
  check: "Check sentence",
  correct: "Correct",
  incorrect: "Try another order",
  model: "Model sentence",
  retry: "Try again",
};

const stateSchema = z.strictObject({
  order: z.array(tokenId).max(maxBankSize),
  selected: tokenId.optional(),
  checked: z.boolean().optional(),
});
type State = z.output<typeof stateSchema>;
const initial: State = { order: [] };

function stateFor(data: SentenceBuilder, state: unknown): State {
  const parsed = stateSchema.safeParse(state);
  if (!parsed.success) return initial;
  const bankIds = new Set([...data.tokens, ...data.distractors].map(({ id }) => id));
  const order = [...new Set(parsed.data.order)]
    .filter((id) => bankIds.has(id))
    .slice(0, data.tokens.length);
  const { selected, checked } = parsed.data;
  return {
    order,
    ...(selected && order.includes(selected) ? { selected } : {}),
    ...(checked && order.length === data.tokens.length ? { checked } : {}),
  };
}

function tileRank(id: string): number {
  let hash = 0x811c9dc5;
  for (const character of id) hash = Math.imul(hash ^ character.charCodeAt(0), 0x01000193);
  return hash >>> 0;
}

function orderedBank(data: SentenceBuilder) {
  const tiles = [...data.tokens, ...data.distractors].sort(
    (left, right) => tileRank(left.id) - tileRank(right.id),
  );
  if (
    gradeSentence(
      data,
      tiles.slice(0, data.tokens.length).map(({ id }) => id),
    )
  )
    tiles.reverse();
  return tiles;
}

function place(data: SentenceBuilder, current: State, id: string, before?: string): State {
  if (before === id) return current;
  if (before && !current.order.includes(before)) return current;
  const order = current.order.filter((tile) => tile !== id);
  if (order.length >= data.tokens.length) return current;
  order.splice(before ? order.indexOf(before) : order.length, 0, id);
  return { order };
}

const plugin = {
  schema: sentenceBuilderSchema,
  tools: {
    create: {
      description:
        "Create a sentence-building activity with token tiles, optional alternative orders and a grammar note.",
      input: saveInput,
      run: ({ title, ...data }: z.output<typeof saveInput>, api: PluginApi<SentenceBuilder>) => {
        const { id } = api.storage.save({ title, data });
        return { id, count: data.tokens.length, lint: lintSentence(data) };
      },
    },
    update: {
      description:
        "Replace a sentence-building activity by ID. Keep token IDs for unchanged tiles.",
      input: updateInput,
      run: (
        { id, title, ...data }: z.output<typeof updateInput>,
        api: PluginApi<SentenceBuilder>,
      ) => {
        api.storage.save({ id, title, data });
        return { id, count: data.tokens.length, lint: lintSentence(data) };
      },
    },
    get: {
      description: "Read a sentence-building activity before editing it.",
      input: z.strictObject({ id: z.uuid() }),
      run: ({ id }: { id: string }, api: PluginApi<SentenceBuilder>) => api.storage.get(id) ?? null,
    },
    list: {
      description: "List sentence-building activities in this subject.",
      input: z.strictObject({}),
      run: (_input: unknown, api: PluginApi<SentenceBuilder>) =>
        api.storage.list().map(({ id, title, data }) => ({ id, title, count: data.tokens.length })),
    },
  },
  renderer({ object: { data }, state, createElement: h }) {
    const { order, selected, checked } = stateFor(data, state);
    const bank = orderedBank(data);
    const byId = new Map(bank.map(({ id, text }, index) => [id, { text, index }]));
    const available = bank.filter(({ id }) => !order.includes(id));
    const selectedIndex = selected ? order.indexOf(selected) : -1;
    const full = order.length === data.tokens.length;
    return h(
      "section",
      null,
      h("p", null, strings.instructions),
      h("h3", null, strings.answer),
      order.length === 0 ? h("p", null, strings.empty) : null,
      h(
        "div",
        { layout: "row" },
        ...order.map((id, position) => {
          const tile = byId.get(id);
          if (!tile) return null;
          return checked
            ? h("span", null, tile.text)
            : h(
                "button",
                { action: `select:${id}`, dragIndex: tile.index, dropAction: `drop:${id}` },
                `${selected === id ? "Selected · " : ""}${position + 1}. ${tile.text}`,
              );
        }),
        !checked ? h("span", { dropAction: "append:" }, strings.end) : null,
      ),
      checked
        ? h(
            "section",
            null,
            h("h3", null, gradeSentence(data, order) ? strings.correct : strings.incorrect),
            h("p", null, h("strong", null, strings.model), " · ", data.sentence),
            h("p", null, data.grammarNote),
            h("button", { action: "restart" }, strings.retry),
          )
        : h(
            "section",
            null,
            selected
              ? h(
                  "div",
                  { layout: "row" },
                  selectedIndex > 0 ? h("button", { action: "earlier" }, strings.earlier) : null,
                  selectedIndex < order.length - 1
                    ? h("button", { action: "later" }, strings.later)
                    : null,
                  h("button", { action: "remove" }, strings.remove),
                )
              : null,
            h("h3", { dropAction: "return:" }, strings.bank),
            full
              ? null
              : h(
                  "div",
                  { layout: "row" },
                  ...available.map(({ id, text }) =>
                    h("button", { action: `add:${id}`, dragIndex: byId.get(id)?.index }, text),
                  ),
                ),
            full
              ? h("button", { action: "check" }, strings.check)
              : h("p", null, `${order.length} of ${data.tokens.length} tiles placed`),
          ),
    );
  },
  action({ object: { data }, state, action, fields, recordAttempt }) {
    const current = stateFor(data, state);
    if (action === "restart") return initial;
    if (current.checked) return current;
    const { order, selected } = current;

    if (action === "check") {
      if (order.length !== data.tokens.length) return current;
      recordAttempt?.({ items: [{ id: "sentence", correct: gradeSentence(data, order) }] });
      return { order, checked: true };
    }
    if (action === "earlier" || action === "later" || action === "remove") {
      if (!selected) return current;
      const index = order.indexOf(selected);
      if (action === "remove") return { order: order.filter((id) => id !== selected) };
      const destination = action === "earlier" ? index - 1 : index + 1;
      const neighbor = order[destination];
      if (neighbor === undefined) return current;
      const next = [...order];
      next[index] = neighbor;
      next[destination] = selected;
      return { order: next, selected };
    }

    const bank = orderedBank(data);
    const separator = action.indexOf(":");
    if (separator === -1) return current;
    const command = action.slice(0, separator);
    const target = action.slice(separator + 1);
    if (command === "select" && order.includes(target))
      return selected === target ? { order } : { order, selected: target };
    if (command === "add" && !order.includes(target) && bank.some(({ id }) => id === target))
      return place(data, current, target);
    if (!/^\d{1,2}$/.test(fields.from ?? "")) return current;
    const tile = bank[Number(fields.from)];
    if (!tile) return current;
    if (command === "return" && target === "")
      return { order: order.filter((id) => id !== tile.id) };
    if (command === "append" && target === "") return place(data, current, tile.id);
    if (command === "drop" && target) return place(data, current, tile.id, target);
    return current;
  },
  review({ data }) {
    const canonical = new Set(data.tokens.map(({ id }) => id));
    const tiles = orderedBank(data)
      .filter(({ id }) => canonical.has(id))
      .map(({ text }) => text);
    return [
      {
        id: "sentence",
        prompt: `Build a sentence from: ${tiles.join(" / ")}`,
        answer: `${data.sentence}

${data.grammarNote}`,
      },
    ];
  },
} satisfies PluginDefinition<SentenceBuilder>;

export default plugin;
