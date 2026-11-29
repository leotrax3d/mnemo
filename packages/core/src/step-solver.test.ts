import { describe, expect, it } from "vitest";
import { checkStep } from "./step-solver.js";

describe("step solver grading", () => {
  const variables = ["x", "y"];

  it("matches expanded expressions with independently sampled variables", () => {
    expect(checkStep("(x + y)^2", "x^2 + 2*x*y + y^2", { variables })).toBe("match");
    expect(checkStep("(x + y)^2", "x^2 + y^2", { variables })).toBe("mismatch");
    expect(checkStep("x", "y", { variables })).toBe("mismatch");
  });

  it("matches rearranged equations and allows consistent reversal", () => {
    expect(checkStep("x + 2 = 5", "x = 3", { variables })).toBe("match");
    expect(checkStep("x + 2 = 5", "3 = x", { variables })).toBe("match");
    expect(checkStep("x + 2 = 5", "x = 4", { variables })).toBe("mismatch");
    expect(checkStep("x = 0", "abs(x) = 0", { variables })).toBe("mismatch");
    expect(checkStep("x = 0", "x", { variables })).toBe("mismatch");
  });

  it("handles constant answers with absolute tolerance", () => {
    expect(checkStep("1/3", "0.333", { tolerance: 0.001 })).toBe("match");
    expect(checkStep("1/3", "0.333", { tolerance: 0 })).toBe("mismatch");
    expect(checkStep("2", "2", { tolerance: Infinity })).toBe("invalid");
    expect(checkStep("2", "2", { tolerance: -0.1 })).toBe("invalid");
  });

  it("requires sufficient finite samples and detects differing sampled domains", () => {
    expect(checkStep("1/x", "x^(-1)", { variables })).toBe("match");
    expect(checkStep("x/x", "1", { variables })).toBe("mismatch");
    expect(checkStep("1/0", "1/0")).toBe("inconclusive");
    expect(checkStep("sqrt(x)", "x^0.5", { variables })).toBe("match");
    expect(checkStep("sqrt(-(x^2))", "sqrt(-(x^2))", { variables })).toBe("inconclusive");
  });

  it.each(["1x", "__proto__", "constructor", "pi", "sqrt"])(
    "rejects invalid or reserved variable name %s",
    (name) => {
      expect(checkStep("1", "1", { variables: [name] })).toBe("invalid");
    },
  );

  it("rejects duplicate variables", () => {
    expect(checkStep("x", "x", { variables: ["x", "x"] })).toBe("invalid");
  });

  it.each([
    "",
    "z",
    "x.constructor",
    "x; x",
    'evaluate("x")',
    "import(x)",
    "f(x) = x",
    "x == 2",
    "x <= 2",
    "x = 2 = 3",
    "[x, 2]",
    "1+".repeat(150) + "1",
  ])("rejects unsupported input %s", (input) => {
    expect(checkStep("x", input, { variables })).toBe("invalid");
  });
});
