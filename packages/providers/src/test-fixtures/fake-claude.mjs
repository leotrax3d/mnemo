// Stand-in for the `claude` CLI in tests: logs argv, echoes each stream-json user message as a
// text delta + result, and ignores the message "hang" (to test interrupts).
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";

const dir = process.env.FAKE_CLAUDE_DIR ?? ".";
const log = (file, line) => fs.appendFileSync(path.join(dir, file), `${line}\n`);
process.on("uncaughtException", (e) => {
  log("err.log", String(e?.stack ?? e));
  process.exit(3);
});
log("argv.log", JSON.stringify(process.argv.slice(2)));
const out = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
out({ type: "system", subtype: "init", session_id: "sess-1" });
readline.createInterface({ input: process.stdin }).on("line", (l) => {
  if (!l.trim()) return;
  const text = JSON.parse(l).message.content[0].text;
  if (text === "hang") return;
  out({
    type: "stream_event",
    event: { type: "content_block_delta", delta: { type: "text_delta", text: `echo:${text}` } },
  });
  out({ type: "result", is_error: false, usage: { input_tokens: 1, output_tokens: 1 } });
});
