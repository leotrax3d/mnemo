import type { PluginApi, PluginDefinition, PluginView } from "@mnemo/core";
import { z } from "zod";
import {
  fadeTextSchema,
  gradePass,
  hiddenTerms,
  lintFadeText,
  passSchema,
  percentages,
  reviewPrompt,
  saveInput,
  updateInput,
  type FadeText,
} from "./fade-text.js";

const workflow = z.strictObject({
  pass: passSchema,
  answers: z.record(z.string().max(80), z.string().max(500)).optional(),
});
const initial = { pass: 0 as const };

function readState(state: unknown): z.output<typeof workflow> {
  const parsed = workflow.safeParse(state);
  return parsed.success ? parsed.data : initial;
}

const plugin = {
  schema: fadeTextSchema,
  tools: {
    create: {
      description: "Create progressive cloze practice from a passage and UTF-16 key-term spans.",
      input: saveInput,
      run: ({ title, ...data }: z.output<typeof saveInput>, api: PluginApi<FadeText>) => {
        const { id } = api.storage.save({ title, data });
        return { id, count: data.keyTerms.length, lint: lintFadeText(data) };
      },
    },
    update: {
      description:
        "Replace a progressive cloze by ID. Reuse unchanged term IDs to preserve reviews.",
      input: updateInput,
      run: ({ id, title, ...data }: z.output<typeof updateInput>, api: PluginApi<FadeText>) => {
        api.storage.save({ id, title, data });
        return { id, count: data.keyTerms.length, lint: lintFadeText(data) };
      },
    },
    list: {
      description: "List progressive cloze objects and their IDs in this workspace.",
      input: z.strictObject({}),
      run: (_input: unknown, api: PluginApi<FadeText>) =>
        api.storage
          .list()
          .map(({ id, title, data }) => ({ id, title, count: data.keyTerms.length })),
    },
    get: {
      description: "Read a progressive cloze and its current text and term IDs before editing.",
      input: z.strictObject({ id: z.uuid() }),
      run: ({ id }: { id: string }, api: PluginApi<FadeText>) => api.storage.get(id) ?? null,
    },
  },
  renderer({ object, state, createElement: h }) {
    const { pass, answers } = readState(state);
    const { text } = object.data;
    const terms = hiddenTerms(object.data, pass);
    const passage: PluginView[] = [];
    let cursor = 0;
    for (const [index, item] of terms.entries()) {
      passage.push(text.slice(cursor, item.start));
      passage.push(
        answers
          ? h("strong", null, item.term)
          : h("label", null, `Gap ${index + 1} `, h("input", { name: `answer_${item.id}` })),
      );
      cursor = item.end;
    }
    passage.push(text.slice(cursor));
    const results = answers ? gradePass(object.data, pass, answers) : undefined;
    const correct = results?.filter((result) => result.correct).length;
    return h(
      "section",
      null,
      h("h3", null, `Pass ${pass + 1} of 4`),
      h(
        "p",
        null,
        `${percentages[pass]}% coverage · ${terms.length} of ${object.data.keyTerms.length} gaps`,
      ),
      h("p", null, ...passage),
      results
        ? h(
            "div",
            null,
            h("p", null, `${correct} of ${results.length} correct`),
            h(
              "ol",
              null,
              ...results.map(({ term, correct }) =>
                h("li", null, correct ? `Correct: ${term}` : `Expected: ${term}`),
              ),
            ),
            pass < 3
              ? h("button", { action: "next" }, "Next pass")
              : h("button", { action: "restart" }, "Start again"),
          )
        : h("button", { action: "grade" }, "Check answers"),
    );
  },
  action({ object, state, action, fields, recordAttempt }) {
    const current = readState(state);
    if (action === "restart") return initial;
    if (action === "next" && current.answers && current.pass < 3) return { pass: current.pass + 1 };
    if (action !== "grade" || current.answers) return current;
    const answers = Object.fromEntries(
      hiddenTerms(object.data, current.pass).map(({ id }) => {
        const key = `answer_${id}`;
        return [key, (fields[key] ?? "").slice(0, 500)];
      }),
    );
    recordAttempt?.({
      items: gradePass(object.data, current.pass, answers).map(({ id, correct }) => ({
        id,
        correct,
      })),
    });
    return { pass: current.pass, answers };
  },
  review: ({ data }) =>
    data.keyTerms.map((term) => ({
      id: term.id,
      prompt: reviewPrompt(data.text, term),
      answer: term.term,
    })),
} satisfies PluginDefinition<FadeText>;

export default plugin;
