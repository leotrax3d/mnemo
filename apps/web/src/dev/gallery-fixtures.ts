/** Gallery fixtures: realistic objects for every renderer (validated against the core schemas in tests). */
import type {
  Animation,
  Deck,
  ImageOcclusion,
  LearningObject,
  MathGenerator,
  Mindmap,
  ObjectType,
  Quiz,
  Sheet,
  Vocab,
} from "@mnemo/core";

const meta = {
  tags: [],
  sourceRefs: [],
  createdAt: "2026-11-27T09:00:00Z",
  updatedAt: "2026-11-27T09:00:00Z",
};

export const deck: Deck = {
  ...meta,
  id: "g-deck",
  type: "deck",
  title: "Cell respiration",
  cards: [
    {
      id: "c1",
      kind: "basic",
      front: "Where does glycolysis take place?",
      back: "In the cytoplasm of the cell.",
    },
    {
      id: "c2",
      kind: "basic",
      front: "Net ATP yield of glycolysis?",
      back: "2 ATP per glucose molecule.",
    },
    {
      id: "c3",
      kind: "cloze",
      front: "The citric acid cycle runs in the {{c1::mitochondrial matrix}}.",
      back: "",
    },
    {
      id: "c4",
      kind: "basic",
      front: "Final electron acceptor in the respiratory chain?",
      back: "Oxygen ($O_2$), forming water.",
    },
    {
      id: "c5",
      kind: "reverse",
      front: "NADH",
      back: "Reduced electron carrier that feeds the respiratory chain.",
    },
    {
      id: "c6",
      kind: "basic",
      front: "What does ATP synthase use to make ATP?",
      back: "The proton gradient across the inner membrane.",
    },
    {
      id: "c7",
      kind: "basic",
      front: "Overall equation of cellular respiration?",
      back: "$$C_6H_{12}O_6 + 6\\,O_2 \\rightarrow 6\\,CO_2 + 6\\,H_2O$$",
    },
  ],
};

export const vocab: Vocab = {
  ...meta,
  id: "g-vocab",
  type: "vocab",
  title: "French Unit 4: At home",
  langFrom: "fr",
  langTo: "en",
  entries: [
    {
      id: "v1",
      term: "la maison",
      translation: "house",
      gender: "f",
      example: "La maison est grande.",
    },
    {
      id: "v2",
      term: "le jardin",
      translation: "garden",
      gender: "m",
      example: "Les enfants jouent dans le jardin.",
    },
    { id: "v3", term: "la cuisine", translation: "kitchen", gender: "f" },
    { id: "v4", term: "l'escalier", translation: "stairs / staircase", gender: "m" },
    {
      id: "v5",
      term: "la fenêtre",
      translation: "window",
      gender: "f",
      example: "Ouvre la fenêtre, s'il te plaît.",
    },
    { id: "v6", term: "le salon", translation: "living room", gender: "m" },
    { id: "v7", term: "déménager", translation: "to move (house)", notes: "Regular -er verb." },
    { id: "v8", term: "le grenier", translation: "attic", gender: "m" },
  ],
};

const leaf = (id: string, label: string, note?: string) => ({
  id,
  label,
  ...(note ? { note } : {}),
  children: [],
});

export const mindmap: Mindmap = {
  ...meta,
  id: "g-map",
  type: "mindmap",
  title: "Cell respiration: overview",
  color: "indigo",
  root: {
    id: "m0",
    label: "Cell respiration",
    children: [
      {
        id: "m1",
        label: "Glycolysis",
        color: "teal",
        style: { icon: "flask-conical" },
        children: [leaf("m11", "Cytoplasm"), leaf("m12", "2 ATP net"), leaf("m13", "2 pyruvate")],
      },
      {
        id: "m2",
        label: "Citric acid cycle",
        color: "amber",
        style: { shape: "note", fill: "outline" },
        children: [leaf("m21", "Mitochondrial matrix"), leaf("m22", "NADH + FADH₂")],
      },
      {
        id: "m3",
        label: "Respiratory chain",
        color: "blue",
        edgeStyle: { ends: "arrow", weight: "bold", animated: true },
        children: [
          leaf("m31", "Inner membrane"),
          leaf("m32", "Proton gradient"),
          leaf("m33", "ATP synthase", "Turbine driven by H⁺ flowing back"),
        ],
      },
      {
        id: "m4",
        label: "Fermentation",
        color: "violet",
        edgeStyle: { line: "dashed" },
        children: [leaf("m41", "No oxygen"), leaf("m42", "Lactate or ethanol")],
      },
    ],
  },
};

export const sheet: Sheet = {
  ...meta,
  id: "g-sheet",
  type: "sheet",
  title: "Summary: cell respiration",
  sections: [
    {
      id: "s1",
      heading: "The big picture",
      markdown:
        "Cells turn glucose into usable energy (**ATP**) in three stages. Most ATP comes from the last stage.\n\n$$C_6H_{12}O_6 + 6\\,O_2 \\rightarrow 6\\,CO_2 + 6\\,H_2O + \\text{ATP}$$\n\n> [!TIP]\n> Remember the order with *Grumpy Cats Run*: Glycolysis, Citric acid cycle, Respiratory chain.",
    },
    {
      id: "s2",
      heading: "Stages",
      markdown:
        "| Stage | Where | ATP per glucose |\n| --- | --- | --- |\n| Glycolysis | Cytoplasm | 2 |\n| Citric acid cycle | Matrix | 2 |\n| Respiratory chain | Inner membrane | ~28 |\n\n```mermaid\nflowchart LR\n  G[Glucose] --> P[Pyruvate]\n  P --> A[Acetyl-CoA]\n  A --> C[Citric acid cycle]\n  C --> R[Respiratory chain]\n```",
    },
    {
      id: "s3",
      heading: "Common mistakes",
      markdown:
        "- Glycolysis does **not** need oxygen.\n- The proton gradient, not NADH itself, drives ATP synthase.\n\n> [!WARNING]\n> Fermentation regenerates NAD⁺ but makes no extra ATP beyond glycolysis.",
    },
  ],
};

export const quiz: Quiz = {
  ...meta,
  id: "g-quiz",
  type: "quiz",
  title: "Glycolysis check",
  questions: [
    {
      id: "q1",
      kind: "single",
      prompt: "Where does glycolysis take place?",
      options: ["Mitochondrial matrix", "Cytoplasm", "Inner membrane", "Nucleus"],
      answer: 1,
      explanation: "Glycolysis runs in the cytoplasm and needs no organelle.",
    },
    {
      id: "q2",
      kind: "multi",
      prompt: "Which are products of glycolysis?",
      options: ["Pyruvate", "ATP", "Oxygen", "NADH"],
      answer: [0, 1, 3],
      explanation:
        "Glycolysis yields 2 pyruvate, 2 ATP (net) and 2 NADH. Oxygen is consumed later, in the respiratory chain.",
    },
    {
      id: "q3",
      kind: "truefalse",
      prompt: "Glycolysis requires oxygen.",
      answer: false,
      explanation: "It is anaerobic, which is why fermentation can follow it.",
    },
    {
      id: "q4",
      kind: "short",
      prompt: "Which molecule is the final electron acceptor of the respiratory chain?",
      answer: "Oxygen",
      explanation: "$O_2$ takes up the electrons and protons and becomes water.",
    },
  ],
};

const shape = (
  id: string,
  x: number,
  y: number,
  label: string,
  tone: "default" | "primary" | "muted" | "success" = "default",
) => ({ kind: "shape", id, shape: "rect", x, y, w: 18, h: 16, label, tone }) as const;

export const animation: Animation = {
  ...meta,
  id: "g-anim",
  type: "animation",
  title: "From glucose to ATP",
  kind: "process",
  steps: [
    {
      id: "a1",
      title: "Glycolysis",
      text: "Glucose (6 carbons) is split into two pyruvate in the cytoplasm. Net gain: **2 ATP**.",
      scene: {
        aspect: "16:9",
        elements: [
          shape("glu", 15, 50, "Glucose", "primary"),
          shape("pyr", 45, 50, "2 Pyruvate"),
          { kind: "arrow", id: "e1", from: "glu", to: "pyr", label: "+2 ATP", tone: "success" },
          {
            kind: "label",
            id: "where",
            x: 30,
            y: 85,
            text: "Cytoplasm",
            size: "sm",
            tone: "muted",
          },
        ],
        highlight: ["glu", "pyr", "e1"],
      },
    },
    {
      id: "a2",
      title: "Citric acid cycle",
      text: "Pyruvate enters the mitochondrion and is broken down to $CO_2$, loading NADH and FADH₂.",
      scene: {
        aspect: "16:9",
        elements: [
          shape("glu", 15, 50, "Glucose", "muted"),
          shape("pyr", 40, 50, "2 Pyruvate"),
          {
            kind: "shape",
            id: "cac",
            shape: "circle",
            x: 68,
            y: 50,
            w: 22,
            h: 40,
            label: "Cycle",
            tone: "primary",
          },
          { kind: "arrow", id: "e2", from: "pyr", to: "cac", tone: "default" },
          {
            kind: "label",
            id: "where",
            x: 68,
            y: 85,
            text: "Mitochondrial matrix",
            size: "sm",
            tone: "muted",
          },
        ],
        highlight: ["cac", "e2"],
      },
    },
    {
      id: "a3",
      title: "Respiratory chain",
      text: "NADH hands its electrons to the chain, which pumps protons across the inner membrane.",
      scene: {
        aspect: "16:9",
        elements: [
          {
            kind: "shape",
            id: "cac",
            shape: "circle",
            x: 25,
            y: 50,
            w: 18,
            h: 32,
            label: "Cycle",
            tone: "muted",
          },
          shape("chain", 60, 50, "Chain", "primary"),
          { kind: "arrow", id: "e3", from: "cac", to: "chain", label: "NADH", tone: "default" },
          { kind: "label", id: "h", x: 60, y: 18, text: "H⁺ H⁺ H⁺", size: "md", tone: "warning" },
          { kind: "arrow", id: "e4", from: "chain", to: "h", tone: "warning" },
        ],
        highlight: ["chain", "e4", "h"],
      },
    },
    {
      id: "a4",
      title: "ATP synthase",
      text: "Protons flow back through ATP synthase, which turns like a turbine and makes most of the ATP.",
      scene: {
        aspect: "16:9",
        elements: [
          shape("chain", 35, 50, "Chain", "muted"),
          { kind: "label", id: "h", x: 60, y: 18, text: "H⁺ H⁺ H⁺", size: "md", tone: "warning" },
          {
            kind: "shape",
            id: "syn",
            shape: "diamond",
            x: 60,
            y: 55,
            w: 16,
            h: 26,
            label: "Synthase",
            tone: "primary",
          },
          { kind: "arrow", id: "e5", from: "h", to: "syn", tone: "warning" },
          shape("atp", 88, 55, "~28 ATP", "success"),
          { kind: "arrow", id: "e6", from: "syn", to: "atp", tone: "success" },
        ],
        highlight: ["syn", "atp", "e6"],
      },
    },
  ],
};

/** The image lives in `src/dev/assets/` and is registered as a local asset by the gallery. */
export const GALLERY_ASSET = "cell-demo.png";

export const imageOcclusion: ImageOcclusion = {
  ...meta,
  id: "galOcc01",
  type: "image_occlusion",
  title: "Parts of an animal cell",
  image: { asset: GALLERY_ASSET, width: 640, height: 400, alt: "Diagram of an animal cell" },
  mode: "hide_one",
  masks: [
    { id: "m1", shape: "ellipse", x: 28.1, y: 33.8, w: 21.9, h: 27.5, label: "Nucleus" },
    {
      id: "m2",
      shape: "ellipse",
      x: 60.6,
      y: 27.5,
      w: 13.1,
      h: 10,
      label: "Mitochondrion",
      hint: "Makes ATP",
    },
    { id: "m3", shape: "rect", x: 23.4, y: 70, w: 14.1, h: 12.5, label: "Endoplasmic reticulum" },
    {
      id: "m4",
      shape: "rect",
      x: 5.5,
      y: 44,
      w: 7,
      h: 12,
      label: "Cell membrane",
      proposed: true,
    },
  ],
};

export const mathGenerator: MathGenerator = {
  ...meta,
  id: "galMath01",
  type: "math_generator",
  title: "Speed, distance, time",
  templates: [
    {
      id: "t1",
      text: "A car travels {d} km in {t} h. What is its average speed?",
      vars: { d: [20, 200, 5], t: [1, 5, 0.5] },
      answer: "d/t",
      unit: "km/h",
      decimals: 1,
      explanation: "Speed is distance divided by time: $v = d / t$.",
    },
    {
      id: "t2",
      text: "A train runs at {v} km/h for {t} h. How far does it get?",
      vars: { v: [60, 180, 10], t: [0.5, 4, 0.5] },
      answer: "v*t",
      unit: "km",
    },
    {
      id: "t3",
      text: "A right triangle has legs $a = {a}$ and $b = {b}$. How long is the hypotenuse?",
      vars: { a: [3, 12, 1], b: [4, 16, 1] },
      answer: "sqrt(a^2 + b^2)",
      decimals: 2,
    },
  ],
};

export const GALLERY_FIXTURES: Record<ObjectType, LearningObject> = {
  deck,
  vocab,
  mindmap,
  sheet,
  quiz,
  animation,
  image_occlusion: imageOcclusion,
  math_generator: mathGenerator,
};

/** The same objects without items (mind map: the root alone). */
export function emptyOf(o: LearningObject): LearningObject {
  switch (o.type) {
    case "deck":
      return { ...o, cards: [] };
    case "vocab":
      return { ...o, entries: [] };
    case "mindmap":
      return { ...o, root: { ...o.root, children: [] } };
    case "sheet":
      return { ...o, sections: [] };
    case "quiz":
      return { ...o, questions: [] };
    case "animation":
      return { ...o, steps: [] };
    case "image_occlusion":
      return { ...o, masks: [] };
    case "math_generator":
      return { ...o, templates: [] };
  }
}
