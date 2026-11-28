import {
  paletteVariable,
  type PaletteHue,
  type ResolvedEdgeStyle,
  type ResolvedNodeStyle,
} from "@mnemo/core";
import {
  BaseEdge,
  getBezierPath,
  getSmoothStepPath,
  getStraightPath,
  type Edge,
  type EdgeProps,
} from "@xyflow/react";
import { useMemo, type CSSProperties } from "react";
import rough from "roughjs";

interface EdgeAppearance extends Record<string, unknown> {
  hue: PaletteHue;
  appearance: ResolvedEdgeStyle;
  rough: boolean;
  markerPrefix: string;
}
export type MindmapEdgeType = Edge<EdgeAppearance, "mindmap">;

const generator = rough.generator();
const WIDTH: Record<ResolvedEdgeStyle["weight"], number> = { thin: 1.25, regular: 2, bold: 3 };

function seedFor(id: string): number {
  let seed = 1;
  for (const char of id) seed = (Math.imul(seed, 31) + (char.codePointAt(0) ?? 0)) >>> 0;
  return seed & 0x7fffffff || 1;
}

export function MindmapEdge(props: EdgeProps<MindmapEdgeType>) {
  const { data, id } = props;
  const shape = data?.appearance.shape;
  const [path] =
    shape === "straight"
      ? getStraightPath(props)
      : shape === "elbow"
        ? getSmoothStepPath({ ...props, borderRadius: 0 })
        : getBezierPath(props);
  const width = WIDTH[data?.appearance.weight ?? "thin"];
  const handDrawn = data?.rough === true;
  const drawn = useMemo(
    () =>
      handDrawn
        ? generator.toPaths(
            generator.path(path, {
              seed: seedFor(id),
              roughness: 0.58,
              bowing: 0.22,
              disableMultiStroke: true,
              strokeWidth: width,
            }),
          )[0]?.d
        : undefined,
    [handDrawn, id, path, width],
  );
  if (!data) return null;

  const { animated, ends, line } = data.appearance;
  const arrow = `url(#${data.markerPrefix}-${data.hue}-arrow)`;
  const dot = `url(#${data.markerPrefix}-${data.hue}-dot)`;
  const markerEnd = ends === "dot" ? dot : ends === "none" ? undefined : arrow;
  const dotted = line === "dotted";
  const style: CSSProperties = {
    stroke: paletteVariable(data.hue, "ink"),
    strokeWidth: width,
    strokeDasharray: dotted ? "1 6" : line === "dashed" || animated ? "8 5" : undefined,
    strokeLinecap: dotted ? "round" : undefined,
    animation: animated ? `mm-dash-${dotted ? "7" : "13"} 1.2s linear infinite` : undefined,
  };
  return (
    <BaseEdge
      id={id}
      path={drawn ?? path}
      markerStart={ends === "double-arrow" ? arrow : undefined}
      markerEnd={markerEnd}
      style={style}
      interactionWidth={0}
    />
  );
}

export function MindmapMarkers({
  prefix,
  hues,
}: {
  prefix: string;
  hues: ReadonlySet<PaletteHue>;
}) {
  return (
    <svg aria-hidden className="pointer-events-none absolute size-0">
      <defs>
        {[...hues].map((hue) => {
          const fill = paletteVariable(hue, "ink");
          return (
            <g key={hue}>
              <marker
                id={`${prefix}-${hue}-arrow`}
                viewBox="0 0 8 8"
                markerWidth="7"
                markerHeight="7"
                refX="7"
                refY="4"
                orient="auto-start-reverse"
              >
                <path d="M0 0 L8 4 L0 8 Z" fill={fill} />
              </marker>
              <marker
                id={`${prefix}-${hue}-dot`}
                viewBox="0 0 8 8"
                markerWidth="6"
                markerHeight="6"
                refX="4"
                refY="4"
              >
                <circle cx="4" cy="4" r="2.8" fill={fill} />
              </marker>
            </g>
          );
        })}
      </defs>
    </svg>
  );
}

export function MindmapSurface({
  appearance,
  width,
  height,
  hue,
  root,
  selected,
  flashing,
}: {
  appearance: ResolvedNodeStyle;
  width: number;
  height: number;
  hue: PaletteHue;
  root: boolean;
  selected: boolean;
  flashing: boolean;
}) {
  const strong = root || flashing || appearance.fill === "solid";
  const fill =
    appearance.fill === "outline" && !flashing
      ? "var(--background)"
      : paletteVariable(hue, strong ? "fillStrong" : "fill");
  const highlighted = selected || appearance.emphasis === "highlight";
  const ink = paletteVariable(hue, "ink");
  const border =
    highlighted || appearance.fill === "outline" ? ink : paletteVariable(hue, "border");
  const outline = { fill, stroke: border, strokeWidth: highlighted ? 2 : 1 };
  let surface;
  switch (appearance.shape) {
    case "circle":
      surface = <circle cx={width / 2} cy={height / 2} r={height / 2 - 1} {...outline} />;
      break;
    case "diamond":
      surface = (
        <path
          d={`M ${width / 2} 1 L ${width - 1} ${height / 2} L ${width / 2} ${height - 1} L 1 ${height / 2} Z`}
          {...outline}
        />
      );
      break;
    case "note":
      surface = (
        <>
          <path d={`M 1 1 H ${width - 14} L ${width - 1} 14 V ${height - 1} H 1 Z`} {...outline} />
          <path d={`M ${width - 14} 1 V 14 H ${width - 1}`} fill="none" stroke={border} />
        </>
      );
      break;
    default: {
      const radius =
        appearance.shape === "pill" ? height / 2 : appearance.shape === "rounded" ? 12 : 2;
      surface = <rect x="1" y="1" width={width - 2} height={height - 2} rx={radius} {...outline} />;
    }
  }
  return (
    <svg
      aria-hidden
      viewBox={`0 0 ${width} ${height}`}
      className="mm-node-surface pointer-events-none absolute inset-0 size-full overflow-visible"
      style={
        highlighted
          ? { filter: `drop-shadow(0 0 3px color-mix(in oklab, ${ink} 40%, transparent))` }
          : undefined
      }
    >
      {surface}
    </svg>
  );
}
