import { describe, expect, it } from "vitest";
import { remarkCallouts, takeCallout } from "./callouts";

const quote = (text: string) => ({
  type: "blockquote",
  children: [{ type: "paragraph", children: [{ type: "text", value: text }] }],
});

describe("callouts", () => {
  it("reads and strips the marker", () => {
    const q = quote("[!TIP]\nUse the mnemonic.");
    expect(takeCallout(q)).toBe("tip");
    expect(q.children[0]?.children[0]?.value).toBe("Use the mnemonic.");
  });

  it("ignores plain quotes", () => {
    expect(takeCallout(quote("Just a quote"))).toBeNull();
    expect(takeCallout(quote("[!UNKNOWN] x"))).toBeNull();
  });

  it("drops a paragraph that only held the marker", () => {
    const q = quote("[!NOTE]");
    expect(takeCallout(q)).toBe("note");
    expect(q.children).toHaveLength(0);
  });

  it("tags blockquotes in a tree", () => {
    const tree = { type: "root", children: [quote("[!warning] Careful")] };
    remarkCallouts()(tree);
    expect(tree.children[0]).toMatchObject({
      data: { hProperties: { "data-callout": "warning" } },
    });
  });
});
