/**
 * A scripted stand-in for Ollama, so the smoke test runs the real server, tool loop and MCP
 * tools without any AI model. It answers /api/version, /api/tags, /api/show and /api/chat:
 * a turn asking for a mind map creates one, any other turn creates a deck; once the tool
 * result is back it replies with a short text. Attached sources become sourceRefs.
 */
import http from "node:http";

const CARDS = [
  {
    kind: "basic",
    front: "Which organelle makes most of a cell's ATP?",
    back: "The mitochondrion",
  },
  { kind: "cloze", front: "The {{c1::nucleus}} stores the cell's DNA." },
  { kind: "basic", front: "What do ribosomes build?", back: "Proteins" },
];

const MINDMAP = {
  label: "The cell",
  children: [
    { label: "Nucleus", children: [{ label: "DNA" }] },
    { label: "Mitochondria", children: [{ label: "ATP" }] },
    { label: "Ribosomes" },
  ],
};

function text(content) {
  return typeof content === "string" ? content : JSON.stringify(content ?? "");
}

function reply(messages) {
  const last = messages.at(-1);
  if (last?.role === "tool") return [{ message: { role: "assistant", content: "Done." } }];
  const user = [...messages].reverse().find((m) => m.role === "user");
  const body = text(user?.content);
  const source = /<source id="([^"]+)"/.exec(body)?.[1];
  const sourceRefs = source ? [`${source}:0`] : [];
  const call = /mind ?map/i.test(body)
    ? { name: "create_mindmap", arguments: { title: "The cell", sourceRefs, root: MINDMAP } }
    : { name: "create_deck", arguments: { title: "Cell biology", sourceRefs, cards: CARDS } };
  return [
    { message: { role: "assistant", content: "On it. " } },
    { message: { role: "assistant", content: "", tool_calls: [{ function: call }] } },
  ];
}

export function startFakeOllama(port) {
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const json = (body) => {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(body));
      };
      if (req.url === "/api/version") return json({ version: "0.40.0" });
      if (req.url === "/api/tags") return json({ models: [{ name: "fake:1b" }] });
      if (req.url === "/api/show") return json({ capabilities: ["completion", "tools"] });
      if (req.url === "/api/chat") {
        const { messages = [] } = JSON.parse(raw || "{}");
        const lines = [...reply(messages), { done: true, prompt_eval_count: 10, eval_count: 5 }];
        res.writeHead(200, { "content-type": "application/x-ndjson" });
        return res.end(lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
      }
      res.writeHead(404).end();
    });
  });
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve(server)));
}
