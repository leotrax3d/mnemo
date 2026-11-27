import type { Scene, SceneElement } from "@mnemo/core";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { ASPECT_SIZE, arrowPoints, shapeBox, toView } from "@/lib/scene";
import { cn } from "@/lib/utils";

type Tone = SceneElement["tone"];

/** Semantic tones → theme colors. The renderer owns every size and color. */
const SHAPE_TONE: Record<Tone, string> = {
  default: "fill-card stroke-foreground/70",
  muted: "fill-muted stroke-muted-foreground/40",
  primary: "fill-foreground stroke-foreground",
  success: "fill-emerald-50 stroke-emerald-600 dark:fill-emerald-950",
  warning: "fill-amber-50 stroke-amber-600 dark:fill-amber-950",
  danger: "fill-red-50 stroke-red-600 dark:fill-red-950",
};
const TEXT_TONE: Record<Tone, string> = {
  default: "fill-foreground",
  muted: "fill-muted-foreground",
  primary: "fill-foreground",
  success: "fill-emerald-700 dark:fill-emerald-400",
  warning: "fill-amber-700 dark:fill-amber-400",
  danger: "fill-red-600 dark:fill-red-400",
};
const ARROW_TONE: Record<Tone, string> = {
  default: "stroke-foreground/60 fill-foreground/60",
  muted: "stroke-muted-foreground/50 fill-muted-foreground/50",
  primary: "stroke-foreground fill-foreground",
  success: "stroke-emerald-600 fill-emerald-600",
  warning: "stroke-amber-600 fill-amber-600",
  danger: "stroke-red-600 fill-red-600",
};
const LABEL_SIZE = { sm: 3, md: 3.8, lg: 5.2 } as const;

/** Declarative scene as SVG. Elements keep their ID across steps, so they move smoothly. */
export function SceneView({
  scene,
  className,
  label,
}: {
  scene: Scene;
  className?: string;
  label?: string;
}) {
  const reduce = useReducedMotion();
  const { w, h } = ASPECT_SIZE[scene.aspect];
  const hl = new Set(scene.highlight);
  const dim = (id: string) => (hl.size > 0 && !hl.has(id) ? 0.35 : 1);
  const transition = { duration: reduce ? 0 : 0.35, ease: "easeOut" as const };

  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      className={cn("block h-auto w-full select-none", className)}
      role="img"
      aria-label={label}
      data-testid="scene"
    >
      <AnimatePresence initial={false}>
        {scene.elements.map((el) => {
          if (el.kind === "arrow") {
            const pts = arrowPoints(el, scene.elements, scene.aspect);
            if (!pts) return null;
            const { from, to } = pts;
            const angle = Math.atan2(to.y - from.y, to.x - from.x);
            const head = 2.2;
            const a1 = angle + Math.PI - 0.45;
            const a2 = angle + Math.PI + 0.45;
            const geo = `${from.x.toFixed(1)},${from.y.toFixed(1)},${to.x.toFixed(1)},${to.y.toFixed(1)}`;
            const strong = hl.has(el.id);
            return (
              <motion.g
                key={`${el.id}@${geo}`}
                className={ARROW_TONE[el.tone]}
                initial={{ opacity: 0 }}
                animate={{ opacity: dim(el.id) }}
                exit={{ opacity: 0 }}
                transition={transition}
              >
                <line
                  x1={from.x}
                  y1={from.y}
                  x2={to.x - Math.cos(angle) * head * 0.6}
                  y2={to.y - Math.sin(angle) * head * 0.6}
                  strokeWidth={strong ? 0.9 : 0.55}
                  strokeLinecap="round"
                />
                <path
                  d={`M${to.x},${to.y} L${to.x + Math.cos(a1) * head},${to.y + Math.sin(a1) * head} L${to.x + Math.cos(a2) * head},${to.y + Math.sin(a2) * head} Z`}
                  strokeWidth={0.2}
                />
                {el.label && (
                  <text
                    x={(from.x + to.x) / 2}
                    y={(from.y + to.y) / 2 - 1.6}
                    textAnchor="middle"
                    className="fill-muted-foreground stroke-none"
                    fontSize={2.8}
                  >
                    {el.label}
                  </text>
                )}
              </motion.g>
            );
          }
          if (el.kind === "label") {
            const p = toView(el, scene.aspect);
            return (
              <motion.text
                key={el.id}
                initial={{ opacity: 0, x: p.x, y: p.y }}
                animate={{ opacity: dim(el.id), x: p.x, y: p.y }}
                exit={{ opacity: 0 }}
                transition={transition}
                textAnchor="middle"
                dominantBaseline="middle"
                fontSize={LABEL_SIZE[el.size]}
                fontWeight={el.size === "lg" || hl.has(el.id) ? 600 : 400}
                className={TEXT_TONE[el.tone]}
              >
                {el.text}
              </motion.text>
            );
          }
          const box = shapeBox(el, scene.aspect);
          const strong = hl.has(el.id);
          return (
            <motion.g
              key={el.id}
              initial={{ opacity: 0, x: box.cx, y: box.cy }}
              animate={{ opacity: dim(el.id), x: box.cx, y: box.cy }}
              exit={{ opacity: 0 }}
              transition={transition}
            >
              <ShapeOutline shape={el.shape} w={box.w} h={box.h} tone={el.tone} strong={strong} />
              {el.label && (
                <text
                  textAnchor="middle"
                  dominantBaseline="middle"
                  fontSize={Math.min(3.6, box.h * 0.45)}
                  fontWeight={strong ? 600 : 500}
                  className={el.tone === "primary" ? "fill-background" : TEXT_TONE[el.tone]}
                >
                  {el.label}
                </text>
              )}
            </motion.g>
          );
        })}
      </AnimatePresence>
    </svg>
  );
}

function ShapeOutline({
  shape,
  w,
  h,
  tone,
  strong,
}: {
  shape: Extract<SceneElement, { kind: "shape" }>["shape"];
  w: number;
  h: number;
  tone: Tone;
  strong: boolean;
}) {
  const props = {
    className: SHAPE_TONE[tone],
    strokeWidth: strong ? 0.9 : 0.45,
    vectorEffect: "non-scaling-stroke" as const,
  };
  const sw = { ...props, vectorEffect: undefined };
  if (shape === "rect")
    return <rect x={-w / 2} y={-h / 2} width={w} height={h} rx={Math.min(2, h / 4)} {...sw} />;
  if (shape === "circle") return <circle r={Math.min(w, h) / 2} {...sw} />;
  if (shape === "ellipse") return <ellipse rx={w / 2} ry={h / 2} {...sw} />;
  return <polygon points={`0,${-h / 2} ${w / 2},0 0,${h / 2} ${-w / 2},0`} {...sw} />;
}
