import { z } from "zod";
import { ID_PATTERN } from "./ids.js";
import { MAX_EXPRESSION_LENGTH, templateProblems } from "./math.js";
import { OBJECT_TYPES } from "./object-types.js";
import { PALETTE_HUES, type PaletteHue } from "./palette.js";
import {
  EdgeStyleSchema,
  NodeStyleSchema,
  ObjectStyleSchema,
  type EdgeStyle,
  type NodeStyle,
} from "./styles.js";

/* ------------------------------------------------------------------ primitives */

export const IdSchema = z.string().regex(ID_PATTERN, "must be 1-40 chars of A-Z a-z 0-9 _ -");
const Timestamp = z.iso.datetime({ offset: true });

/** "required" for a missing field instead of Zod's "expected string, received undefined". */
const required = {
  error: (iss: { input: unknown }) => (iss.input === undefined ? "required" : undefined),
};
const text = (max: number) =>
  z.string(required).trim().min(1, "empty").max(max, `over ${max} chars`);
const optText = (max: number) => z.string().trim().max(max, `over ${max} chars`).optional();

/** Duplicate item IDs inside one array break incremental edits, so reject them. */
function uniqueIds(items: readonly { id: string }[], ctx: z.RefinementCtx, field: string): void {
  const seen = new Set<string>();
  items.forEach((item, i) => {
    if (seen.has(item.id)) {
      ctx.addIssue({
        code: "custom",
        path: [field, i, "id"],
        message: `duplicate id "${item.id}"`,
      });
    }
    seen.add(item.id);
  });
}

/* ------------------------------------------------------------------ common */

export const SourceRefSchema = z.strictObject({
  sourceId: IdSchema,
  chunk: z.number().int().min(0).optional(),
  page: z.number().int().min(1).optional(),
});
export type SourceRef = z.infer<typeof SourceRefSchema>;

const metaShape = {
  id: IdSchema,
  title: text(200),
  tags: z.array(text(40)).max(30).default([]),
  sourceRefs: z.array(SourceRefSchema).max(100).default([]),
  createdAt: Timestamp,
  updatedAt: Timestamp,
};

export const ObjectMetaSchema = z.strictObject({
  ...metaShape,
  type: z.enum(OBJECT_TYPES),
});
export type ObjectMeta = z.infer<typeof ObjectMetaSchema>;

/* ------------------------------------------------------------------ deck */

export const CARD_KINDS = ["basic", "reverse", "cloze"] as const;
const CLOZE_PATTERN = /\{\{c\d+::[^}]+\}\}/;

export const DeckCardBaseSchema = z.strictObject({
  id: IdSchema,
  kind: z.enum(CARD_KINDS).default("basic"),
  front: text(4000),
  back: z.string().trim().max(4000, "over 4000 chars").default(""),
  hint: optText(500),
  extra: optText(4000),
});

function refineCard(card: z.output<typeof DeckCardBaseSchema>, ctx: z.RefinementCtx): void {
  if (card.kind === "cloze") {
    if (!CLOZE_PATTERN.test(card.front)) {
      ctx.addIssue({
        code: "custom",
        path: ["front"],
        message: "cloze card needs a deletion like {{c1::answer}}",
      });
    }
  } else if (!card.back) {
    ctx.addIssue({ code: "custom", path: ["back"], message: "empty" });
  }
}

export const DeckCardSchema = DeckCardBaseSchema.superRefine(refineCard);
export type DeckCard = z.infer<typeof DeckCardSchema>;

export const DeckSchema = z
  .strictObject({
    ...metaShape,
    type: z.literal("deck"),
    cards: z.array(DeckCardSchema).max(5000),
  })
  .superRefine((o, ctx) => uniqueIds(o.cards, ctx, "cards"));
export type Deck = z.infer<typeof DeckSchema>;

/* ------------------------------------------------------------------ vocab */

export const GENDERS = ["m", "f", "n", "c"] as const;
const LangSchema = z
  .string()
  .regex(/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/, 'must be a language tag like "en" or "pt-BR"');

export const VocabEntryBaseSchema = z.strictObject({
  id: IdSchema,
  term: text(300),
  translation: text(300),
  example: optText(1000),
  gender: z.enum(GENDERS).optional(),
  notes: optText(2000),
});
export const VocabEntrySchema = VocabEntryBaseSchema;
export type VocabEntry = z.infer<typeof VocabEntrySchema>;

export const VocabSchema = z
  .strictObject({
    ...metaShape,
    type: z.literal("vocab"),
    langFrom: LangSchema,
    langTo: LangSchema,
    entries: z.array(VocabEntrySchema).max(10000),
  })
  .superRefine((o, ctx) => uniqueIds(o.entries, ctx, "entries"));
export type Vocab = z.infer<typeof VocabSchema>;

/* ------------------------------------------------------------------ mindmap */

export const PaletteHueSchema = z.enum(PALETTE_HUES);

interface MindmapAppearance {
  color?: PaletteHue | undefined;
  style?: NodeStyle | undefined;
  /** Style for the connector from this node's parent. */
  edgeStyle?: EdgeStyle | undefined;
}

export interface MindmapNode extends MindmapAppearance {
  id: string;
  label: string;
  note?: string | undefined;
  children: MindmapNode[];
}
export interface MindmapNodeInput extends MindmapAppearance {
  id: string;
  label: string;
  note?: string | undefined;
  children?: MindmapNodeInput[] | undefined;
}

export const MINDMAP_MAX_DEPTH = 8;
export const MINDMAP_MAX_NODES = 1000;

export const MindmapNodeSchema: z.ZodType<MindmapNode, MindmapNodeInput> = z.lazy(() =>
  z.strictObject({
    id: IdSchema,
    label: text(200),
    note: optText(2000),
    color: PaletteHueSchema.optional(),
    style: NodeStyleSchema.optional(),
    edgeStyle: EdgeStyleSchema.optional(),
    children: z.array(MindmapNodeSchema).max(50).default([]),
  }),
);

/** Calls `fn` for every node, depth-first, root first. Root has depth 0. */
export function walkMindmap(
  node: MindmapNode,
  fn: (node: MindmapNode, depth: number, path: (string | number)[]) => void,
  depth = 0,
  path: (string | number)[] = ["root"],
): void {
  fn(node, depth, path);
  node.children.forEach((child, i) => walkMindmap(child, fn, depth + 1, [...path, "children", i]));
}

export const MindmapSchema = z
  .strictObject({
    ...metaShape,
    type: z.literal("mindmap"),
    root: MindmapNodeSchema,
    color: PaletteHueSchema.optional(),
    style: ObjectStyleSchema.optional(),
  })
  .superRefine((o, ctx) => {
    const seen = new Set<string>();
    let count = 0;
    walkMindmap(o.root, (node, depth, path) => {
      count++;
      if (seen.has(node.id)) {
        ctx.addIssue({
          code: "custom",
          path: [...path, "id"],
          message: `duplicate id "${node.id}"`,
        });
      }
      seen.add(node.id);
      if (depth > MINDMAP_MAX_DEPTH) {
        ctx.addIssue({ code: "custom", path, message: `deeper than ${MINDMAP_MAX_DEPTH} levels` });
      }
    });
    if (count > MINDMAP_MAX_NODES) {
      ctx.addIssue({ code: "custom", path: ["root"], message: `over ${MINDMAP_MAX_NODES} nodes` });
    }
  });
export type Mindmap = z.infer<typeof MindmapSchema>;

/* ------------------------------------------------------------------ sheet */

export const SheetSectionBaseSchema = z.strictObject({
  id: IdSchema,
  heading: text(200),
  markdown: z.string().max(50000, "over 50000 chars"),
});
export const SheetSectionSchema = SheetSectionBaseSchema;
export type SheetSection = z.infer<typeof SheetSectionSchema>;

export const SheetSchema = z
  .strictObject({
    ...metaShape,
    type: z.literal("sheet"),
    sections: z.array(SheetSectionSchema).max(500),
  })
  .superRefine((o, ctx) => uniqueIds(o.sections, ctx, "sections"));
export type Sheet = z.infer<typeof SheetSchema>;

/* ------------------------------------------------------------------ quiz */

export const QUESTION_KINDS = ["single", "multi", "truefalse", "short"] as const;

/**
 * `answer` depends on `kind`: single → option index, multi → option indexes,
 * truefalse → boolean, short → expected text.
 */
export const QuizQuestionBaseSchema = z.strictObject({
  id: IdSchema,
  kind: z.enum(QUESTION_KINDS),
  prompt: text(2000),
  options: z.array(text(500)).min(2, "needs at least 2 options").max(10).optional(),
  answer: z.union([
    z.number().int().min(0),
    z.array(z.number().int().min(0)).min(1),
    z.boolean(),
    z.string().trim().min(1, "empty").max(500),
  ]),
  explanation: text(2000),
});

function refineQuestion(q: z.output<typeof QuizQuestionBaseSchema>, ctx: z.RefinementCtx): void {
  const issue = (path: string, message: string) =>
    ctx.addIssue({ code: "custom", path: [path], message });
  const n = q.options?.length ?? 0;
  const inRange = (i: number) => i < n;
  switch (q.kind) {
    case "single":
      if (!q.options) issue("options", "single needs options");
      if (typeof q.answer !== "number") issue("answer", "single needs an option index, e.g. 0");
      else if (q.options && !inRange(q.answer)) issue("answer", `index ${q.answer} out of range`);
      break;
    case "multi":
      if (!q.options) issue("options", "multi needs options");
      if (!Array.isArray(q.answer)) issue("answer", "multi needs option indexes, e.g. [0, 2]");
      else if (q.options && !q.answer.every(inRange)) issue("answer", "index out of range");
      else if (new Set(q.answer).size !== q.answer.length) issue("answer", "duplicate index");
      break;
    case "truefalse":
      if (q.options) issue("options", "truefalse takes no options");
      if (typeof q.answer !== "boolean") issue("answer", "truefalse needs true or false");
      break;
    case "short":
      if (q.options) issue("options", "short takes no options");
      if (typeof q.answer !== "string") issue("answer", "short needs the expected text");
      break;
  }
}

export const QuizQuestionSchema = QuizQuestionBaseSchema.superRefine(refineQuestion);
export type QuizQuestion = z.infer<typeof QuizQuestionSchema>;

export const QuizSchema = z
  .strictObject({
    ...metaShape,
    type: z.literal("quiz"),
    questions: z.array(QuizQuestionSchema).max(500),
  })
  .superRefine((o, ctx) => uniqueIds(o.questions, ctx, "questions"));
export type Quiz = z.infer<typeof QuizSchema>;

/* ------------------------------------------------------------------ animation */

export const ANIMATION_KINDS = ["steps", "timeline", "process"] as const;
/** Semantic tones. The renderer maps them to theme colors. */
export const TONES = ["default", "muted", "primary", "success", "warning", "danger"] as const;
export const SHAPES = ["rect", "circle", "ellipse", "diamond"] as const;

/** Scene coordinates are a 0-100 grid on both axes; the renderer scales to the aspect ratio. */
const Coord = z.number().min(0).max(100);
const Point = z.strictObject({ x: Coord, y: Coord });

const SceneShapeSchema = z.strictObject({
  kind: z.literal("shape"),
  id: IdSchema,
  shape: z.enum(SHAPES),
  x: Coord,
  y: Coord,
  w: Coord.default(10),
  h: Coord.default(10),
  label: optText(120),
  tone: z.enum(TONES).default("default"),
});
const SceneLabelSchema = z.strictObject({
  kind: z.literal("label"),
  id: IdSchema,
  x: Coord,
  y: Coord,
  text: text(300),
  size: z.enum(["sm", "md", "lg"]).default("md"),
  tone: z.enum(TONES).default("default"),
});
const SceneArrowSchema = z.strictObject({
  kind: z.literal("arrow"),
  id: IdSchema,
  /** Element ID or a point. */
  from: z.union([IdSchema, Point]),
  to: z.union([IdSchema, Point]),
  label: optText(120),
  tone: z.enum(TONES).default("default"),
});

export const SceneElementSchema = z.discriminatedUnion("kind", [
  SceneShapeSchema,
  SceneLabelSchema,
  SceneArrowSchema,
]);
export type SceneElement = z.infer<typeof SceneElementSchema>;

export const SceneSchema = z
  .strictObject({
    aspect: z.enum(["16:9", "4:3", "1:1"]).default("16:9"),
    elements: z.array(SceneElementSchema).max(80),
    /** Element IDs to emphasize in this step. */
    highlight: z.array(IdSchema).max(80).default([]),
  })
  .superRefine((scene, ctx) => {
    const ids = new Set<string>();
    scene.elements.forEach((el, i) => {
      if (ids.has(el.id)) {
        ctx.addIssue({
          code: "custom",
          path: ["elements", i, "id"],
          message: `duplicate id "${el.id}"`,
        });
      }
      ids.add(el.id);
    });
    scene.elements.forEach((el, i) => {
      if (el.kind !== "arrow") return;
      for (const end of ["from", "to"] as const) {
        const ref = el[end];
        if (typeof ref === "string" && !ids.has(ref)) {
          ctx.addIssue({
            code: "custom",
            path: ["elements", i, end],
            message: `unknown element "${ref}"`,
          });
        }
      }
    });
    scene.highlight.forEach((id, i) => {
      if (!ids.has(id)) {
        ctx.addIssue({
          code: "custom",
          path: ["highlight", i],
          message: `unknown element "${id}"`,
        });
      }
    });
  });
export type Scene = z.infer<typeof SceneSchema>;

export const AnimationStepBaseSchema = z.strictObject({
  id: IdSchema,
  title: text(200),
  text: z.string().trim().max(4000, "over 4000 chars").default(""),
  scene: SceneSchema.optional(),
});
export const AnimationStepSchema = AnimationStepBaseSchema;
export type AnimationStep = z.infer<typeof AnimationStepSchema>;

export const AnimationSchema = z
  .strictObject({
    ...metaShape,
    type: z.literal("animation"),
    kind: z.enum(ANIMATION_KINDS).default("steps"),
    steps: z.array(AnimationStepSchema).max(200),
  })
  .superRefine((o, ctx) => uniqueIds(o.steps, ctx, "steps"));
export type Animation = z.infer<typeof AnimationSchema>;

/* ------------------------------------------------------------------ image occlusion */

export const MASK_SHAPES = ["rect", "ellipse"] as const;
export const OCCLUSION_MODES = ["hide_one", "hide_all"] as const;
/** Workspace asset file: `<id>.<ext>` in `workspaces/<slug>/assets/`. */
export const ASSET_NAME_PATTERN = /^[A-Za-z0-9_-]{1,40}\.(png|jpe?g|webp|gif)$/;

/** Mask geometry is in percent of the image (0-100), top-left origin, so any size renders. */
const Pct = z.number().min(0).max(100);
export const OcclusionMaskBaseSchema = z.strictObject({
  id: IdSchema,
  shape: z.enum(MASK_SHAPES).default("rect"),
  x: Pct,
  y: Pct,
  w: Pct.min(0.5, "too small"),
  h: Pct.min(0.5, "too small"),
  /** What is hidden: the answer. */
  label: text(200),
  hint: optText(300),
  /** Proposed by the agent; becomes a review item once the user confirms it. */
  proposed: z.boolean().optional(),
});

function refineMask(m: z.output<typeof OcclusionMaskBaseSchema>, ctx: z.RefinementCtx): void {
  // Half a percent of slack for rounding in the editor.
  if (m.x + m.w > 100.5) ctx.addIssue({ code: "custom", path: ["w"], message: "x + w over 100" });
  if (m.y + m.h > 100.5) ctx.addIssue({ code: "custom", path: ["h"], message: "y + h over 100" });
}

export const OcclusionMaskSchema = OcclusionMaskBaseSchema.superRefine(refineMask);
export type OcclusionMask = z.infer<typeof OcclusionMaskSchema>;

export const OcclusionImageSchema = z.strictObject({
  asset: z.string(required).regex(ASSET_NAME_PATTERN, 'must be an asset file like "a1b2c3.png"'),
  width: z.number().int().min(1).max(20000).optional(),
  height: z.number().int().min(1).max(20000).optional(),
  alt: optText(300),
});

export const ImageOcclusionSchema = z
  .strictObject({
    ...metaShape,
    type: z.literal("image_occlusion"),
    image: OcclusionImageSchema,
    /** hide_one: only the asked mask is covered; hide_all: every mask is covered. */
    mode: z.enum(OCCLUSION_MODES).default("hide_one"),
    masks: z.array(OcclusionMaskSchema).max(200),
  })
  .superRefine((o, ctx) => uniqueIds(o.masks, ctx, "masks"));
export type ImageOcclusion = z.infer<typeof ImageOcclusionSchema>;

/* ------------------------------------------------------------------ math generator */

const VarRangeSchema = z
  .tuple([z.number(), z.number(), z.number()], {
    error: () => "must be [min, max, step], e.g. [1, 10, 1]",
  })
  .readonly();

export const MathTemplateBaseSchema = z.strictObject({
  id: IdSchema,
  /** Question with `{var}` placeholders. Markdown + KaTeX. */
  text: text(1000),
  vars: z
    .record(z.string(), VarRangeSchema)
    .refine((v) => Object.keys(v).length <= 8, "at most 8 variables"),
  /** Formula over the variables, e.g. "d/t". Evaluated by Mnemo, never by the model. */
  answer: text(MAX_EXPRESSION_LENGTH),
  unit: optText(40),
  /** Absolute tolerance. Default: half the last decimal, or 0.1 % of the answer. */
  tolerance: z.number().min(0).optional(),
  /** Round the answer to this many decimals. */
  decimals: z.number().int().min(0).max(6).optional(),
  explanation: optText(2000),
});

function refineTemplate(t: z.output<typeof MathTemplateBaseSchema>, ctx: z.RefinementCtx): void {
  for (const p of templateProblems(t)) {
    ctx.addIssue({ code: "custom", path: p.path.split("."), message: p.message });
  }
}

export const MathTemplateSchema = MathTemplateBaseSchema.superRefine(refineTemplate);
export type MathTemplate = z.infer<typeof MathTemplateSchema>;

export const MathGeneratorSchema = z
  .strictObject({
    ...metaShape,
    type: z.literal("math_generator"),
    templates: z.array(MathTemplateSchema).max(500),
  })
  .superRefine((o, ctx) => uniqueIds(o.templates, ctx, "templates"));
export type MathGenerator = z.infer<typeof MathGeneratorSchema>;

/* ------------------------------------------------------------------ union */

export const OBJECT_SCHEMAS = {
  deck: DeckSchema,
  vocab: VocabSchema,
  mindmap: MindmapSchema,
  sheet: SheetSchema,
  quiz: QuizSchema,
  animation: AnimationSchema,
  image_occlusion: ImageOcclusionSchema,
  math_generator: MathGeneratorSchema,
} as const;

export type LearningObject =
  Deck | Vocab | Mindmap | Sheet | Quiz | Animation | ImageOcclusion | MathGenerator;
export type LearningObjectOf<T extends LearningObject["type"]> = Extract<
  LearningObject,
  { type: T }
>;

/**
 * Validates any learning object. Dispatches on `type` first so errors point at the right
 * schema instead of listing every union member.
 */
export const LearningObjectSchema: z.ZodType<LearningObject, unknown> = z
  .unknown()
  .superRefine((value, ctx) => {
    const type = (value as { type?: unknown } | null)?.type;
    if (!(typeof type === "string" && type in OBJECT_SCHEMAS)) {
      ctx.addIssue({
        code: "custom",
        path: ["type"],
        message: `must be one of ${OBJECT_TYPES.join("|")}`,
      });
    }
  })
  .pipe(
    z.unknown().transform((value, ctx) => {
      const type = (value as { type: keyof typeof OBJECT_SCHEMAS }).type;
      const res = OBJECT_SCHEMAS[type].safeParse(value);
      if (res.success) return res.data as LearningObject;
      for (const issue of res.error.issues) {
        ctx.addIssue({ code: "custom", path: issue.path, message: issue.message });
      }
      return z.NEVER;
    }),
  );

/* ------------------------------------------------------------------ workspace */

export const WORKSPACE_COLORS = [
  "zinc",
  "red",
  "orange",
  "amber",
  "emerald",
  "teal",
  "sky",
  "blue",
  "violet",
  "pink",
] as const;
export type WorkspaceColor = (typeof WORKSPACE_COLORS)[number];

export const WorkspaceSchema = z.strictObject({
  id: IdSchema,
  name: text(80),
  color: z.enum(WORKSPACE_COLORS).default("zinc"),
  createdAt: Timestamp,
});
export type Workspace = z.infer<typeof WorkspaceSchema>;
