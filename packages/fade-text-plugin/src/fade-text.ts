import { z } from "zod";

const textLimit = 12_000;
const keyTerm = z.strictObject({
  id: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/),
  term: z
    .string()
    .min(1)
    .max(120)
    .regex(/[\p{L}\p{N}]/u),
  start: z.number().int().min(0).max(textLimit),
  end: z.number().int().min(1).max(textLimit),
});

const shape = {
  text: z.string().min(1).max(textLimit),
  keyTerms: z.array(keyTerm).min(1).max(40),
};
export type FadeText = z.output<z.ZodObject<typeof shape>>;
export type KeyTerm = z.output<typeof keyTerm>;

function splitsSurrogate(text: string, offset: number): boolean {
  return (
    /^[\uD800-\uDBFF]$/.test(text.charAt(offset - 1)) &&
    /^[\uDC00-\uDFFF]$/.test(text.charAt(offset))
  );
}

function validateSpans({ text, keyTerms }: FadeText, ctx: z.RefinementCtx): void {
  const invalid = (index: number, field: keyof KeyTerm, message: string) =>
    ctx.addIssue({ code: "custom", path: ["keyTerms", index, field], message });
  const ids = new Set<string>();
  const spans = keyTerms
    .map((term, index) => ({ ...term, index }))
    .sort((a, b) => a.start - b.start);
  let previousEnd = 0;
  for (const { id, term, start, end, index } of spans) {
    if (ids.has(id)) invalid(index, "id", "Key term IDs must be unique");
    ids.add(id);
    if (
      end <= start ||
      end > text.length ||
      splitsSurrogate(text, start) ||
      splitsSurrogate(text, end)
    ) {
      invalid(index, "end", "Use valid UTF-16 offsets at text boundaries with an exclusive end");
      continue;
    }
    if (start < previousEnd) invalid(index, "start", "Key term spans must not overlap");
    previousEnd = Math.max(previousEnd, end);
    if (text.slice(start, end) !== term || term !== term.trim())
      invalid(
        index,
        "term",
        "The term must exactly match text.slice(start, end) without outer spaces",
      );
  }
}

const title = z.string().trim().min(1).max(200);
export const fadeTextSchema = z.strictObject(shape).superRefine(validateSpans);
export const saveInput = z.strictObject({ ...shape, title }).superRefine(validateSpans);
export const updateInput = z
  .strictObject({ ...shape, title, id: z.uuid() })
  .superRefine(validateSpans);

export const percentages = [25, 50, 75, 100] as const;
export const passSchema = z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]);
export type Pass = z.output<typeof passSchema>;

export function hiddenTerms(data: FadeText, pass: Pass): KeyTerm[] {
  const count = Math.ceil((data.keyTerms.length * percentages[pass]) / 100);
  return data.keyTerms.slice(0, count).sort((a, b) => a.start - b.start);
}

function normalize(text: string): string {
  return text
    .normalize("NFKD")
    .toLowerCase()
    .replace(/(\p{Script=Latin})\p{Mark}+/gu, "$1")
    .normalize("NFC")
    .trim()
    .replace(/[.!?,;:]+$/, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function answerMatches(given: string, expected: string): boolean {
  const answer = normalize(given);
  return answer !== "" && answer === normalize(expected);
}

export function gradePass(data: FadeText, pass: Pass, answers: Record<string, string>) {
  return hiddenTerms(data, pass).map(({ id, term }) => ({
    id,
    term,
    correct: answerMatches(answers[`answer_${id}`] ?? "", term),
  }));
}

export function lintFadeText({ keyTerms }: FadeText): string[] {
  const hints: string[] = [];
  if (keyTerms.length < 4) hints.push("Use at least four key terms so every pass adds a gap.");
  if (new Set(keyTerms.map(({ term }) => normalize(term))).size < keyTerms.length)
    hints.push("Prefer different key terms to practice more concepts.");
  return hints;
}

export function reviewPrompt(text: string, { start, end }: KeyTerm): string {
  const before = Array.from(text.slice(0, start)).slice(-90).join("").trimStart();
  const after = Array.from(text.slice(end)).slice(0, 90).join("").trimEnd();
  return `${before}[…]${after}`;
}
