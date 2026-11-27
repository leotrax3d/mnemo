import { describe, expect, it } from "vitest";
import { readNdjson } from "./tutor";

function streamOf(chunks: string[]): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  return new ReadableStream({
    start(c) {
      for (const ch of chunks) c.enqueue(enc.encode(ch));
      c.close();
    },
  });
}

describe("readNdjson", () => {
  it("joins lines split across chunks and skips blank or broken lines", async () => {
    const out: unknown[] = [];
    await readNdjson(
      streamOf(['{"type":"te', 'xt","delta":"a"}\n\n', "not json\n", '{"type":"done"}']),
      (l) => out.push(l),
    );
    expect(out).toEqual([{ type: "text", delta: "a" }, { type: "done" }]);
  });

  it("decodes multi-byte characters split across chunks", async () => {
    const bytes = new TextEncoder().encode('{"type":"text","delta":"Grün"}\n');
    const cut = bytes.indexOf(0xc3) + 1; // between the two bytes of "ü"
    const out: { delta?: string }[] = [];
    await readNdjson<{ delta?: string }>(
      new ReadableStream({
        start(c) {
          c.enqueue(bytes.slice(0, cut));
          c.enqueue(bytes.slice(cut));
          c.close();
        },
      }),
      (l) => out.push(l),
    );
    expect(out[0]?.delta).toBe("Grün");
  });
});
