/**
 * Safe arithmetic for math generators. Answers are always computed here, never by the model.
 *
 * Expressions are parsed with mathjs (number-only build) and the syntax tree is checked against
 * an allow-list before anything is evaluated: numbers, the template's own variables, `pi`/`e`,
 * arithmetic operators, parentheses and a short list of pure functions. Assignments, property
 * access, matrices, strings, ranges, function definitions and every other mathjs function are
 * rejected, so input like `import(...)`, `evaluate("...")` or `a.constructor` never runs.
 */
import { all, create, type MathNode } from "mathjs/number";

if (!all) throw new Error("mathjs: factory map missing");
const math = create(all);
const parse = math.parse;

/** Functions an expression may call. All are pure number → number. */
export const MATH_FUNCTIONS = [
  "sqrt",
  "cbrt",
  "abs",
  "round",
  "floor",
  "ceil",
  "min",
  "max",
  "sin",
  "cos",
  "tan",
  "asin",
  "acos",
  "atan",
  "log",
  "log10",
  "log2",
  "exp",
  "pow",
] as const;
const FUNCTIONS = new Set<string>(MATH_FUNCTIONS);
const CONSTANTS: Record<string, number> = { pi: Math.PI, e: Math.E };
/** mathjs names operators by function: `a / b` is `divide`. */
const OPERATORS = new Set([
  "add",
  "subtract",
  "multiply",
  "divide",
  "pow",
  "mod",
  "unaryMinus",
  "unaryPlus",
]);

export const MAX_EXPRESSION_LENGTH = 300;
/** Variable names: a letter, then letters, digits or `_`; not a function or constant name. */
export const VAR_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_]{0,15}$/;

export class MathExpressionError extends Error {
  override readonly name = "MathExpressionError";
}

export function isReservedName(name: string): boolean {
  return FUNCTIONS.has(name) || name in CONSTANTS;
}

function check(node: MathNode, vars: ReadonlySet<string>): void {
  switch (node.type) {
    case "ConstantNode": {
      const value = (node as unknown as { value: unknown }).value;
      if (typeof value !== "number") throw new MathExpressionError("only numbers are allowed");
      return;
    }
    case "SymbolNode": {
      const name = (node as unknown as { name: string }).name;
      if (vars.has(name) || name in CONSTANTS) return;
      throw new MathExpressionError(`unknown variable "${name}"`);
    }
    case "ParenthesisNode":
      check((node as unknown as { content: MathNode }).content, vars);
      return;
    case "OperatorNode": {
      const op = node as unknown as { fn: string; op: string; args: MathNode[] };
      if (!OPERATORS.has(op.fn)) throw new MathExpressionError(`operator "${op.op}" not allowed`);
      op.args.forEach((a) => check(a, vars));
      return;
    }
    case "FunctionNode": {
      const fn = node as unknown as { fn: MathNode; args: MathNode[] };
      const name = fn.fn.type === "SymbolNode" ? (fn.fn as unknown as { name: string }).name : "";
      if (!FUNCTIONS.has(name)) {
        throw new MathExpressionError(`function "${name || "?"}" not allowed`);
      }
      if (fn.args.length === 0 || fn.args.length > 4) {
        throw new MathExpressionError(`${name}: wrong number of arguments`);
      }
      fn.args.forEach((a) => check(a, vars));
      return;
    }
    default:
      throw new MathExpressionError(`${node.type.replace(/Node$/, "").toLowerCase()} not allowed`);
  }
}

/**
 * Parses and allow-list checks `expr` for the given variable names. Throws a one-line
 * `MathExpressionError`. Returns a function evaluating it for a scope.
 */
export function compileExpression(
  expr: string,
  varNames: Iterable<string>,
): (scope: Record<string, number>) => number {
  if (expr.length > MAX_EXPRESSION_LENGTH) {
    throw new MathExpressionError(`over ${MAX_EXPRESSION_LENGTH} chars`);
  }
  if (!expr.trim()) throw new MathExpressionError("empty");
  let node: MathNode;
  try {
    node = parse(expr);
  } catch (err) {
    throw new MathExpressionError(`can't parse: ${(err as Error).message.split("\n")[0]}`);
  }
  const vars = new Set(varNames);
  check(node, vars);
  const code = node.compile();
  return (scope) => {
    const full: Record<string, number> = { ...CONSTANTS };
    for (const name of vars) {
      const v = scope[name];
      if (typeof v !== "number") throw new MathExpressionError(`missing value for "${name}"`);
      full[name] = v;
    }
    const out: unknown = code.evaluate(full);
    if (typeof out !== "number") throw new MathExpressionError("result is not a number");
    return out;
  };
}

/** Evaluates an expression without variables, e.g. a typed answer like "3/4". Null if invalid. */
export function evaluateConstant(expr: string): number | null {
  try {
    const v = compileExpression(expr, [])({});
    return Number.isFinite(v) ? v : null;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ templates */

/** `[min, max, step]`: values min, min+step, … ≤ max. */
export type VarRange = readonly [number, number, number];

export interface MathTemplateLike {
  text: string;
  vars: Record<string, VarRange>;
  answer: string;
  unit?: string | undefined;
  tolerance?: number | undefined;
  decimals?: number | undefined;
}

export interface MathInstance {
  values: Record<string, number>;
  /** The question with every `{var}` filled in. */
  question: string;
  answer: number;
}

const PLACEHOLDER = /\{([A-Za-z][A-Za-z0-9_]*)\}/g;

/** Variable names used as `{name}` in a template text. */
export function placeholders(text: string): string[] {
  return [...new Set([...text.matchAll(PLACEHOLDER)].map((m) => m[1] ?? ""))];
}

/** Number of distinct values of a range. */
export function rangeSize([min, max, step]: VarRange): number {
  return Math.floor((max - min) / step + 1e-9) + 1;
}

function stepDecimals(n: number): number {
  const s = String(n);
  if (s.includes("e-")) return Number(s.split("e-")[1]);
  return s.includes(".") ? (s.split(".")[1]?.length ?? 0) : 0;
}

/** Rounds to the decimals of the range so 0.1 + 0.2 shows as 0.3. */
function valueAt(range: VarRange, i: number): number {
  const [min, , step] = range;
  const d = Math.max(stepDecimals(min), stepDecimals(step));
  return Number((min + i * step).toFixed(Math.min(d, 10)));
}

export function formatNumber(n: number, decimals?: number): string {
  return String(decimals === undefined ? Number(n.toPrecision(12)) : Number(n.toFixed(decimals)));
}

/** Small deterministic PRNG (mulberry32), so an instance can be recreated from its seed. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function fill(text: string, values: Record<string, number>): string {
  return text.replace(PLACEHOLDER, (all, name: string) =>
    name in values ? formatNumber(values[name] ?? 0) : all,
  );
}

/**
 * One random instance of a template. Values that make the answer non-finite (e.g. a division
 * by zero) are re-drawn a few times; throws if none works.
 */
export function generateInstance(t: MathTemplateLike, seed: number): MathInstance {
  const names = Object.keys(t.vars);
  const evaluate = compileExpression(t.answer, names);
  const rand = seededRandom(seed);
  for (let attempt = 0; attempt < 25; attempt++) {
    const values: Record<string, number> = {};
    for (const name of names) {
      const range = t.vars[name] as VarRange;
      values[name] = valueAt(range, Math.floor(rand() * rangeSize(range)));
    }
    const raw = evaluate(values);
    if (!Number.isFinite(raw)) continue;
    const answer = t.decimals === undefined ? raw : Number(raw.toFixed(t.decimals));
    return { values, question: fill(t.text, values), answer };
  }
  throw new MathExpressionError("answer is not a finite number for the given ranges");
}

/** Problems with a template, as `field: message` (empty when fine). Used by the schema. */
export function templateProblems(t: MathTemplateLike): { path: string; message: string }[] {
  const out: { path: string; message: string }[] = [];
  const names = Object.keys(t.vars);
  for (const name of names) {
    if (!VAR_NAME_PATTERN.test(name)) out.push({ path: `vars.${name}`, message: "invalid name" });
    else if (isReservedName(name)) out.push({ path: `vars.${name}`, message: "reserved name" });
    const range = t.vars[name] as VarRange;
    const [min, max, step] = range;
    if (!(step > 0)) out.push({ path: `vars.${name}`, message: "step must be > 0" });
    else if (min > max) out.push({ path: `vars.${name}`, message: "min is larger than max" });
    else if (rangeSize(range) > 100000)
      out.push({ path: `vars.${name}`, message: "over 100000 values" });
  }
  for (const p of placeholders(t.text)) {
    if (!(p in t.vars)) out.push({ path: "text", message: `{${p}} is not in vars` });
  }
  if (out.length) return out;
  try {
    compileExpression(t.answer, names);
  } catch (err) {
    return [{ path: "answer", message: (err as Error).message }];
  }
  try {
    generateInstance(t, 1);
  } catch (err) {
    out.push({ path: "answer", message: (err as Error).message });
  }
  return out;
}

export interface MathCheck {
  correct: boolean;
  /** The parsed number, or null when the input isn't a number. */
  given: number | null;
  expected: number;
}

/**
 * Grades a typed answer. Accepts "12.5", "12,5", "12.5 km/h" and plain arithmetic ("3/4").
 * Tolerance: the template's absolute `tolerance`, else half the last shown decimal when
 * `decimals` is set, else 0.1 % of the answer (at least 1e-9).
 */
export function checkMathAnswer(
  t: Pick<MathTemplateLike, "unit" | "tolerance" | "decimals">,
  expected: number,
  input: string,
): MathCheck {
  let s = input.trim();
  if (t.unit && s.toLowerCase().endsWith(t.unit.toLowerCase())) s = s.slice(0, -t.unit.length);
  s = s
    .trim()
    .replace(/(\d),(\d)/g, "$1.$2")
    .replace(/\s+/g, "");
  const given = s ? evaluateConstant(s) : null;
  if (given === null) return { correct: false, given: null, expected };
  const tol =
    t.tolerance ??
    (t.decimals !== undefined
      ? 0.5 * 10 ** -t.decimals + 1e-12
      : Math.max(Math.abs(expected) * 0.001, 1e-9));
  return { correct: Math.abs(given - expected) <= tol, given, expected };
}
