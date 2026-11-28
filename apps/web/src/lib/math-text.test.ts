import { describe, expect, it } from "vitest";
import { markPlaceholders } from "./math-text";

describe("markPlaceholders", () => {
  it("bolds placeholders in prose and leaves them alone inside math", () => {
    expect(markPlaceholders("A car travels {d} km.")).toBe("A car travels **d** km.");
    expect(markPlaceholders("Legs $a = {a}$ and {b}")).toBe("Legs $a = {a}$ and **b**");
    expect(markPlaceholders("$$x={x}$$ then {y}")).toBe("$$x={x}$$ then **y**");
  });
});
