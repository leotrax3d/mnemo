import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";
import { buildApp } from "./app.js";
import { createContext } from "./context.js";
import { tempDir, testClock } from "./test-utils.js";

const fixture = `
  const input = {
    safeParse(data) { return { success: true, data }; },
    toJSONSchema() { return { type: "object" }; },
  };
  module.exports.default = {
    schema: input,
    tools: { create: { input, description: "Create an attempt fixture", run(_input, api) {
      return api.storage.save({ title: "Practice", data: {} });
    } } },
    action({ action, fields, recordAttempt }) {
      const item = { id: "question", correct: fields.answer === "correct" };
      recordAttempt({ items: [action === "unsafe" ? { ...item, answer: fields.answer } : item] });
      if (action === "double") recordAttempt({ items: [item] });
      return { invalid: action === "invalid", answer: fields.answer };
    },
    renderer({ state, createElement }) {
      return createElement(state?.invalid ? "script" : "p", {}, "Checked");
    },
  };
`;

it("records private plugin outcomes after successful rendering and deduplicates retries", async () => {
  const dataRoot = tempDir();
  const directory = path.join(dataRoot, "plugins", "attempt-probe");
  fs.mkdirSync(path.join(directory, "dist"), { recursive: true });
  fs.writeFileSync(path.join(directory, "dist", "plugin.cjs"), fixture);
  fs.writeFileSync(
    path.join(directory, "mnemo.plugin.json"),
    JSON.stringify({
      name: "attempt-probe",
      version: "1.0.0",
      mnemoApi: "1.0.0",
      permissions: [],
    }),
  );
  const clock = testClock("2026-11-29T10:00:00.000Z");
  const ctx = await createContext({ dataRoot, watch: false, now: clock.now });
  const app = buildApp({ ctx });
  try {
    const wsId = ctx.store.createWorkspace({ name: "Practice" }).id;
    const otherId = ctx.store.createWorkspace({ name: "Other" }).id;
    const base = `/api/workspaces/${wsId}/plugins`;
    const tools = (await app.inject("/api/plugins/tools")).json<{ name: string }[]>();
    const tool = tools[0];
    if (!tool) throw new Error("Expected plugin tool");
    const object = await app.inject({
      method: "POST",
      url: `${base}/tools/${tool.name}`,
      payload: {},
    });
    expect(object.statusCode, object.body).toBe(200);
    const { id } = object.json<{ id: string }>();
    const render = (payload: object) =>
      app.inject({
        method: "POST",
        url: `${base}/attempt-probe/objects/${id}/render`,
        payload,
      });
    const attempts = async () => (await app.inject(`${base}/attempts`)).json();
    expect((await render({})).statusCode).toBe(200);
    for (const action of ["unsafe", "double", "invalid"]) {
      const result = await render({
        action,
        requestId: randomUUID(),
        fields: { answer: "private answer" },
      });
      expect(result.statusCode, result.body).toBe(400);
    }
    expect(
      (await render({ action: "grade", fields: { answer: "private answer" } })).statusCode,
    ).toBe(400);
    expect(await attempts()).toEqual([]);

    const attempt = {
      action: "grade",
      requestId: randomUUID(),
      fields: { answer: "private answer" },
    };
    const pair = await Promise.all([render(attempt), render(attempt)]);
    expect(pair.map(({ statusCode }) => statusCode)).toEqual([200, 200]);
    clock.advance(120_000);
    expect((await render(attempt)).statusCode).toBe(200);
    expect((await render({ ...attempt, fields: { answer: "correct" } })).statusCode).toBe(409);
    const rows = await attempts();
    expect(rows).toEqual([
      {
        plugin: "attempt-probe",
        objectId: id,
        requestId: attempt.requestId,
        createdAt: "2026-11-29T10:00:00.000Z",
        correct: 0,
        total: 1,
        items: [{ id: "question", correct: false }],
      },
    ]);
    expect(JSON.stringify(rows)).not.toContain("private answer");
    expect((await app.inject(`/api/workspaces/${otherId}/plugins/attempts`)).json()).toEqual([]);
    expect((await app.inject(`${base}/attempts?limit=101`)).statusCode).toBe(400);
  } finally {
    await app.close();
    await ctx.close();
    fs.rmSync(dataRoot, { recursive: true, force: true, maxRetries: 3 });
  }
});
