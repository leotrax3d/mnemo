import {
  compileExpression,
  isReservedName,
  MAX_EXPRESSION_LENGTH,
  seededRandom,
  VAR_NAME_PATTERN,
} from "./math.js";

export interface StepCheckOptions {
  variables?: readonly string[];
  /** Absolute tolerance for the compared values. */
  tolerance?: number;
}

export type StepCheck = "match" | "mismatch" | "invalid" | "inconclusive";

const DEFAULT_TOLERANCE = 1e-9;
const SAMPLE_COUNT = 24;
const MIN_FINITE_SAMPLES = 8;

function compileStep(input: string, variables: readonly string[]) {
  if (input.length > 2 * MAX_EXPRESSION_LENGTH + 1) throw new Error("Step is too long");
  const sides = input.split("=", 3);
  const [left, right] = sides;
  if (sides.length > 2 || left === undefined)
    throw new Error("Expected one expression or equation");
  const evaluateLeft = compileExpression(left, variables);
  if (right === undefined) return { equation: false, evaluate: evaluateLeft };
  const evaluateRight = compileExpression(right, variables);
  return {
    equation: true,
    evaluate: (scope: Record<string, number>) => evaluateLeft(scope) - evaluateRight(scope),
  };
}

function sampleValue(
  evaluate: (scope: Record<string, number>) => number,
  scope: Record<string, number>,
): number {
  try {
    return evaluate(scope);
  } catch {
    return NaN;
  }
}

/**
 * Compares expressions at deterministic sample points. For equations, compares left minus
 * right, allowing a consistent reversal. A match describes the sampled values only.
 */
export function checkStep(
  expected: string,
  input: string,
  { variables = [], tolerance = DEFAULT_TOLERANCE }: StepCheckOptions = {},
): StepCheck {
  if (
    !Number.isFinite(tolerance) ||
    tolerance < 0 ||
    new Set(variables).size !== variables.length ||
    variables.some((name) => !VAR_NAME_PATTERN.test(name) || isReservedName(name))
  ) {
    return "invalid";
  }

  let reference: ReturnType<typeof compileStep>;
  let answer: ReturnType<typeof compileStep>;
  try {
    reference = compileStep(expected, variables);
    answer = compileStep(input, variables);
  } catch {
    return "invalid";
  }
  if (reference.equation !== answer.equation) return "mismatch";

  const random = seededRandom(17);
  const sampleCount = variables.length === 0 ? 1 : SAMPLE_COUNT;
  let finiteSamples = 0;
  let same = true;
  let reversed = reference.equation;
  for (let index = 0; index < sampleCount; index++) {
    const scope = Object.fromEntries(
      variables.map((name) => [name, index === 0 ? 0 : random() * 12 - 6]),
    );
    const referenceValue = sampleValue(reference.evaluate, scope);
    const answerValue = sampleValue(answer.evaluate, scope);
    const referenceFinite = Number.isFinite(referenceValue);
    const answerFinite = Number.isFinite(answerValue);
    if (referenceFinite !== answerFinite) return "mismatch";
    if (!referenceFinite) continue;

    finiteSamples++;
    same &&= Math.abs(answerValue - referenceValue) <= tolerance;
    reversed &&= Math.abs(answerValue + referenceValue) <= tolerance;
    if (!same && !reversed) return "mismatch";
  }
  return finiteSamples >= Math.min(MIN_FINITE_SAMPLES, sampleCount) ? "match" : "inconclusive";
}
