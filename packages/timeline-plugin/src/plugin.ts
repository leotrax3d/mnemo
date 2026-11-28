import type { PluginApi, PluginDefinition, PluginView } from "@mnemo/core";
import { z } from "zod";

function validDate(date: string): boolean {
  if (!/^\d{4}(?:-\d{2}(?:-\d{2})?)?$/.test(date)) return false;
  const iso = date.length === 4 ? `${date}-01-01` : date.length === 7 ? `${date}-01` : date;
  const parsed = new Date(`${iso}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().startsWith(iso);
}

const event = z.strictObject({
  id: z.string().min(1).max(80),
  date: z.string().refine(validDate, "Use a valid YYYY, YYYY-MM or YYYY-MM-DD date"),
  title: z.string().trim().min(1).max(200),
  note: z.string().max(2000).optional(),
});
const schema = z
  .strictObject({ events: z.array(event).min(1).max(100) })
  .refine(
    ({ events }) => new Set(events.map((item) => item.id)).size === events.length,
    "Event IDs must be unique",
  );
type Data = z.output<typeof schema>;
const saveInput = z.strictObject({ title: z.string(), events: schema.shape.events });
const updateInput = saveInput.extend({ id: z.uuid() });
const idInput = z.strictObject({ id: z.uuid() });

const stateSchema = z.strictObject({
  mode: z.enum(["browse", "order", "date"]).default("browse"),
  order: z.array(z.string()).optional(),
  index: z.number().int().min(0).default(0),
  feedback: z.string().optional(),
});
function readState(input: unknown) {
  const state = stateSchema.safeParse(input);
  return state.success ? state.data : stateSchema.parse({});
}
function chronological(a: { date: string }, b: { date: string }) {
  return a.date.localeCompare(b.date);
}
function shuffle(ids: string[]) {
  for (let index = ids.length - 1; index > 0; index--) {
    const other = Math.floor(Math.random() * (index + 1));
    const a = ids[index];
    const b = ids[other];
    if (a !== undefined && b !== undefined) [ids[index], ids[other]] = [b, a];
  }
  return ids;
}

const plugin = {
  schema,
  tools: {
    create: {
      description: "Create a historical timeline. Dates may be YYYY, YYYY-MM or YYYY-MM-DD.",
      input: saveInput,
      run: ({ title, events }: z.output<typeof saveInput>, api: PluginApi<Data>) =>
        api.storage.save({ title, data: { events } }),
    },
    update: {
      description: "Replace a timeline by ID. Keep existing event IDs to retain review progress.",
      input: updateInput,
      run: ({ id, title, events }: z.output<typeof updateInput>, api: PluginApi<Data>) =>
        api.storage.save({ id, title, data: { events } }),
    },
    list: {
      description: "List timelines and their events in this workspace.",
      input: z.strictObject({}),
      run: (_input: unknown, api: PluginApi<Data>) => api.storage.list(),
    },
    remove: {
      description: "Delete a timeline and its review progress by ID.",
      input: idInput,
      run: ({ id }: z.output<typeof idInput>, api: PluginApi<Data>) => api.storage.remove(id),
    },
  },
  renderer({ object, state, createElement: h }) {
    const { mode, feedback, index, order } = readState(state);
    const events = [...object.data.events].sort(chronological);
    const current = events[index % events.length];
    const buttons = h(
      "div",
      { layout: "row" },
      h("button", { action: "browse" }, "Browse"),
      h("button", { action: "order" }, "Order the events"),
      h("button", { action: "date" }, "Date this event"),
    );
    let content: PluginView;
    if (mode === "order") {
      content = h(
        "div",
        null,
        h("p", null, "Put the events in chronological order. Drag them or use the move buttons."),
        h(
          "ol",
          null,
          ...(order ?? []).map((id, position) =>
            h(
              "li",
              {
                layout: "row",
                dragIndex: position,
                dropAction: `drop:${position}`,
              },
              events.find((item) => item.id === id)?.title ?? id,
              position > 0 ? h("button", { action: `up:${position}` }, "Move up") : null,
              position < events.length - 1
                ? h("button", { action: `down:${position}` }, "Move down")
                : null,
            ),
          ),
        ),
        h("button", { action: "check" }, "Check order"),
      );
    } else if (mode === "date" && current) {
      content = h(
        "div",
        null,
        h("p", null, current.title),
        h("label", null, "Date (YYYY, YYYY-MM or YYYY-MM-DD) ", h("input", { name: "date" })),
        h(
          "div",
          { layout: "row" },
          h("button", { action: "guess" }, "Check date"),
          h("button", { action: "next" }, "Next event"),
        ),
      );
    } else {
      content = h(
        "ol",
        { layout: "timeline" },
        ...events.map((item) =>
          h(
            "li",
            null,
            h("time", { dateTime: item.date }, item.date),
            h("h3", null, item.title),
            item.note ? h("p", null, item.note) : null,
          ),
        ),
      );
    }
    return h("section", null, buttons, content, feedback ? h("p", null, feedback) : null);
  },
  action({ object, state, action, fields }) {
    const current = readState(state);
    const events = [...object.data.events].sort(chronological);
    if (action === "browse") return { mode: "browse" };
    if (action === "date") return { mode: "date", index: 0 };
    if (action === "order") return { mode: "order", order: shuffle(events.map(({ id }) => id)) };
    if (current.mode === "date") {
      const item = events[current.index % events.length];
      if (!item) return current;
      if (action === "next") return { mode: "date", index: (current.index + 1) % events.length };
      if (action === "guess")
        return {
          ...current,
          feedback: fields.date?.trim() === item.date ? "Correct." : `Expected ${item.date}.`,
        };
    }
    if (current.mode === "order" && current.order) {
      const order = [...current.order];
      const dates = new Map(events.map((item) => [item.id, item.date]));
      if (
        order.length !== events.length ||
        new Set(order).size !== events.length ||
        order.some((id) => !dates.has(id))
      )
        return { mode: "order", order: shuffle(events.map(({ id }) => id)) };
      if (action === "check") {
        const correct = order.every(
          (id, i) => i === 0 || (dates.get(order[i - 1] ?? "") ?? "") <= (dates.get(id) ?? ""),
        );
        return { ...current, feedback: correct ? "Correct." : "Some events are out of order." };
      }
      const match = /^(up|down|drop):(\d+)$/.exec(action);
      if (!match) return current;
      const position = Number(match[2]);
      const from =
        match[1] === "drop"
          ? /^\d+$/.test(fields.from ?? "")
            ? Number(fields.from)
            : -1
          : position;
      const to = match[1] === "up" ? position - 1 : match[1] === "down" ? position + 1 : position;
      if (from < 0 || from >= order.length || to < 0 || to >= order.length) return current;
      const [moved] = order.splice(from, 1);
      if (moved !== undefined) order.splice(to, 0, moved);
      return { mode: "order", order };
    }
    return current;
  },
  review: ({ data }) =>
    data.events.map(({ id, date, title }) => ({
      id,
      prompt: `When did this happen? ${title}`,
      answer: date,
    })),
  exporters: {
    json: (object) => JSON.stringify(object, null, 2),
  },
} satisfies PluginDefinition<Data>;

export default plugin;
