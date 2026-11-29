import { z } from "zod";

export const tokenId = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/);
const token = z.strictObject({ id: tokenId, text: z.string().trim().min(1).max(48) });
export const maxBankSize = 25;
const shape = {
  sentence: z.string().trim().min(1).max(600),
  tokens: z.array(token).min(2).max(maxBankSize),
  distractors: z.array(token).max(maxBankSize - 2),
  accepted: z.array(z.array(tokenId).min(2).max(maxBankSize)).max(10),
  grammarNote: z.string().trim().min(1).max(550),
};

export type SentenceBuilder = z.output<z.ZodObject<typeof shape>>;

function normalized(text: string): string {
  return text.normalize("NFC");
}

function textOrderKey(texts: string[]): string {
  return JSON.stringify(texts.map(normalized));
}

function validateSentence(data: SentenceBuilder, ctx: z.RefinementCtx): void {
  const { tokens, distractors, accepted, sentence } = data;
  const byId = new Map(tokens.map(({ id, text }) => [id, text]));
  const allIds = new Set<string>();
  for (const collection of ["tokens", "distractors"] as const) {
    data[collection].forEach(({ id }, index) => {
      if (allIds.has(id))
        ctx.addIssue({
          code: "custom",
          path: [collection, index, "id"],
          message: "Token IDs must be unique across the bank",
        });
      allIds.add(id);
    });
  }
  if (tokens.length + distractors.length > maxBankSize)
    ctx.addIssue({
      code: "custom",
      path: ["distractors"],
      message: "Use at most 25 tokens and distractors in total",
    });

  const withoutWhitespace = (text: string) => normalized(text).replace(/\s+/gu, "");
  if (withoutWhitespace(tokens.map(({ text }) => text).join("")) !== withoutWhitespace(sentence))
    ctx.addIssue({
      code: "custom",
      path: ["sentence"],
      message: "Use the same text and punctuation as the canonical tokens in order",
    });

  const canonicalTexts = new Set(tokens.map(({ text }) => normalized(text)));
  distractors.forEach(({ text }, index) => {
    if (canonicalTexts.has(normalized(text)))
      ctx.addIssue({
        code: "custom",
        path: ["distractors", index, "text"],
        message: "Distractors must look different from the canonical tokens",
      });
  });

  const knownOrders = new Set([textOrderKey(tokens.map(({ text }) => text))]);
  accepted.forEach((order, index) => {
    if (
      order.length !== tokens.length ||
      new Set(order).size !== order.length ||
      order.some((id) => !byId.has(id))
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["accepted", index],
        message: "Include every canonical token ID exactly once",
      });
      return;
    }
    const key = textOrderKey(order.map((id) => byId.get(id) ?? ""));
    if (knownOrders.has(key))
      ctx.addIssue({
        code: "custom",
        path: ["accepted", index],
        message: "Use a distinct alternative word order",
      });
    knownOrders.add(key);
  });
}

const title = z.string().trim().min(1).max(200);
export const sentenceBuilderSchema = z.strictObject(shape).superRefine(validateSentence);
export const saveInput = z.strictObject({ title, ...shape }).superRefine(validateSentence);
export const updateInput = z
  .strictObject({ id: z.uuid(), title, ...shape })
  .superRefine(validateSentence);

export function gradeSentence(data: SentenceBuilder, order: string[]): boolean {
  if (order.length !== data.tokens.length || new Set(order).size !== order.length) return false;
  const byId = new Map(data.tokens.map(({ id, text }) => [id, text]));
  if (order.some((id) => !byId.has(id))) return false;

  // Learners cannot distinguish tiles with identical text.
  const keyFor = (ids: string[]) => textOrderKey(ids.map((id) => byId.get(id) ?? ""));
  const submitted = keyFor(order);
  return [data.tokens.map(({ id }) => id), ...data.accepted].some(
    (candidate) => keyFor(candidate) === submitted,
  );
}

export function lintSentence({ tokens }: SentenceBuilder): string[] {
  return new Set(tokens.map(({ text }) => normalized(text))).size < 2
    ? ["Use at least two distinct token texts for ordering practice."]
    : [];
}
