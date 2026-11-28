import { describe, expect, it } from "vitest";
import { fixture } from "./fixtures/index.js";
import {
  MathExpressionError,
  checkMathAnswer,
  compileExpression,
  evaluateConstant,
  generateInstance,
  placeholders,
  rangeSize,
  templateProblems,
} from "./math.js";
import { MathGeneratorSchema } from "./schemas.js";

const speed = {
  text: "A car travels {d} km in {t} h. Speed?",
  vars: { d: [20, 200, 5], t: [1, 5, 0.5] } as Record<string, [number, number, number]>,
  answer: "d/t",
  unit: "km/h",
};

describe("safe expression evaluator", () => {
  it("evaluates arithmetic, functions and constants", () => {
    expect(compileExpression("d/t", ["d", "t"])({ d: 100, t: 4 })).toBe(25);
    expect(compileExpression("sqrt(a^2 + b^2)", ["a", "b"])({ a: 3, b: 4 })).toBe(5);
    expect(compileExpression("2*pi*r", ["r"])({ r: 1 })).toBeCloseTo(6.2832, 4);
    expect(compileExpression("max(a, b) - min(a, b)", ["a", "b"])({ a: 2, b: 9 })).toBe(7);
    expect(compileExpression("-x + 7 mod 3", ["x"])({ x: 1 })).toBe(0);
    expect(evaluateConstant("3/4")).toBe(0.75);
  });

  it.each([
    ["import({}, {override: true})", /function "import" not allowed/],
    ['evaluate("1+1")', /function "evaluate" not allowed/],
    ['parse("1")', /function "parse" not allowed/],
    ["createUnit('foo')", /not allowed/],
    ["x = 5", /assignment not allowed/],
    ["f(x) = x", /not allowed/],
    ["a.constructor", /not allowed/],
    ['a["constructor"]', /not allowed/],
    ["[1, 2, 3]", /array not allowed/],
    ["{a: 1}", /object not allowed/],
    ["1:10", /range not allowed/],
    ["x > 1 ? 1 : 2", /not allowed/],
    ['"hello"', /only numbers/],
    ["cos", /unknown variable "cos"|not allowed/],
    ["y + 1", /unknown variable "y"/],
    ["x; x", /not allowed/],
    ["2 +", /can't parse/],
  ])("rejects %s", (expr, message) => {
    expect(() => compileExpression(expr, ["x", "a"])).toThrow(MathExpressionError);
    expect(() => compileExpression(expr, ["x", "a"])).toThrow(message);
  });

  it("rejects overly long input and never evaluates rejected input", () => {
    expect(() => compileExpression("1+".repeat(200) + "1", [])).toThrow(/over 300 chars/);
    expect(evaluateConstant('evaluate("process.exit()")')).toBeNull();
    expect(evaluateConstant("1/0")).toBeNull();
  });
});

describe("templates", () => {
  it("finds placeholders and range sizes", () => {
    expect(placeholders(speed.text)).toEqual(["d", "t"]);
    expect(rangeSize([20, 200, 5])).toBe(37);
    expect(rangeSize([1, 5, 0.5])).toBe(9);
    expect(rangeSize([0.1, 0.3, 0.1])).toBe(3);
  });

  it("generates reproducible instances with values on the grid", () => {
    const a = generateInstance(speed, 42);
    expect(generateInstance(speed, 42)).toEqual(a);
    expect(a.answer).toBeCloseTo((a.values.d ?? 0) / (a.values.t ?? 1), 10);
    expect(((a.values.d ?? 0) - 20) % 5).toBe(0);
    expect(a.question).toBe(`A car travels ${a.values.d} km in ${a.values.t} h. Speed?`);
    const seen = new Set(Array.from({ length: 30 }, (_, i) => generateInstance(speed, i).question));
    expect(seen.size).toBeGreaterThan(10);
  });

  it("rounds to decimals and redraws values that break the formula", () => {
    const t = {
      text: "{a}/{b}",
      vars: { a: [1, 1, 1], b: [0, 1, 1] } as Record<string, [number, number, number]>,
      answer: "a/b",
      decimals: 2,
    };
    for (let seed = 0; seed < 20; seed++) expect(generateInstance(t, seed).answer).toBe(1);
    const never = {
      ...t,
      vars: { a: [1, 1, 1], b: [0, 0, 1] } as Record<string, [number, number, number]>,
    };
    expect(() => generateInstance(never, 1)).toThrow(/not a finite number/);
  });

  it("reports template problems", () => {
    expect(templateProblems(speed)).toEqual([]);
    expect(templateProblems({ ...speed, text: "{d} in {x}" })).toEqual([
      { path: "text", message: "{x} is not in vars" },
    ]);
    expect(templateProblems({ ...speed, vars: { d: [5, 1, 1], t: [1, 2, 0] } })).toEqual([
      { path: "vars.d", message: "min is larger than max" },
      { path: "vars.t", message: "step must be > 0" },
    ]);
    expect(templateProblems({ ...speed, vars: { ...speed.vars, pi: [1, 2, 1] } })[0]?.message).toBe(
      "reserved name",
    );
    expect(templateProblems({ ...speed, answer: "import(d)" })[0]).toEqual({
      path: "answer",
      message: 'function "import" not allowed',
    });
  });

  it("validates math generators in the schema", () => {
    expect(MathGeneratorSchema.safeParse(fixture("math_generator")).success).toBe(true);
    const bad = fixture("math_generator") as { templates: { answer: string }[] };
    if (bad.templates[0]) bad.templates[0].answer = "d.constructor";
    const res = MathGeneratorSchema.safeParse(bad);
    expect(res.success).toBe(false);
    expect(res.error?.issues[0]?.path).toEqual(["templates", 0, "answer"]);
  });
});

describe("grading", () => {
  it("accepts tolerance, commas, units and fractions", () => {
    expect(checkMathAnswer(speed, 25, "25").correct).toBe(true);
    expect(checkMathAnswer(speed, 25, "25 km/h").correct).toBe(true);
    expect(checkMathAnswer(speed, 25, "25,0").correct).toBe(true);
    expect(checkMathAnswer(speed, 0.75, "3/4").correct).toBe(true);
    expect(checkMathAnswer(speed, 13.3333, "13.33").correct).toBe(true);
    expect(checkMathAnswer(speed, 13.3333, "13.3").correct).toBe(false);
    expect(checkMathAnswer(speed, 25, "26").correct).toBe(false);
  });

  it("uses decimals and explicit tolerance", () => {
    expect(checkMathAnswer({ decimals: 1 }, 13.3, "13.34").correct).toBe(true);
    expect(checkMathAnswer({ decimals: 1 }, 13.3, "13.4").correct).toBe(false);
    expect(checkMathAnswer({ tolerance: 1 }, 10, "10.9").correct).toBe(true);
  });

  it("treats non-numbers and unsafe input as wrong, without evaluating them", () => {
    expect(checkMathAnswer(speed, 25, "")).toEqual({ correct: false, given: null, expected: 25 });
    expect(checkMathAnswer(speed, 25, "abc").given).toBeNull();
    expect(checkMathAnswer(speed, 25, 'evaluate("25")').given).toBeNull();
    expect(checkMathAnswer(speed, 25, "d/t").given).toBeNull();
  });
});
