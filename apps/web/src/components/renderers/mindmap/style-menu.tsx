import {
  EDGE_ENDS,
  EDGE_LINES,
  EDGE_SHAPES,
  EDGE_WEIGHTS,
  MAP_LAYOUTS,
  NODE_EMPHASES,
  NODE_FILLS,
  NODE_SHAPES,
  PALETTE_HUES,
  VISUAL_ICONS,
  VISUAL_THEMES,
  paletteVariable,
  type EdgeStyle,
  type NodeStyle,
  type ObjectStyle,
  type PaletteHue,
} from "@mnemo/core";
import { Palette } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuPortal,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { t } from "@/i18n";
import type { FlatNode } from "@/lib/mindmap";
import { MINDMAP_ICONS } from "./icons";

function Choices<T extends string>({
  label,
  values,
  value,
  apply,
  preview,
}: {
  label: string;
  values: readonly T[];
  value: T | undefined;
  apply(value: T | undefined): void;
  preview?: (value: T) => ReactNode;
}) {
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>{label}</DropdownMenuSubTrigger>
      <DropdownMenuPortal>
        <DropdownMenuSubContent className="max-h-[min(26rem,65dvh)] overflow-y-auto">
          <DropdownMenuRadioGroup
            value={value ?? "inherit"}
            onValueChange={(next) => apply(values.find((item) => item === next))}
          >
            <DropdownMenuRadioItem value="inherit">
              {t("mindmap.styleInherit")}
            </DropdownMenuRadioItem>
            <DropdownMenuSeparator />
            {values.map((entry) => (
              <DropdownMenuRadioItem
                className="min-h-8 gap-2 capitalize max-sm:min-h-10"
                key={entry}
                value={entry}
              >
                {preview?.(entry)}
                {entry.charAt(0).toUpperCase() + entry.slice(1).replaceAll("-", " ")}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuSubContent>
      </DropdownMenuPortal>
    </DropdownMenuSub>
  );
}

export function MapStyles({
  style,
  save,
}: {
  style?: ObjectStyle;
  save(style: ObjectStyle): void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" className="pointer-coarse:h-11">
          <Palette />
          {t("mindmap.style")}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <Choices
          label={t("mindmap.styleTheme")}
          values={VISUAL_THEMES}
          value={style?.theme}
          apply={(theme) => save({ ...style, theme })}
        />
        <Choices
          label={t("mindmap.styleLayout")}
          values={MAP_LAYOUTS}
          value={style?.layout}
          apply={(layout) => save({ ...style, layout })}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

interface NodeVisualPatch {
  color?: PaletteHue | null;
  style?: NodeStyle;
  edgeStyle?: EdgeStyle;
}

export function NodeStyles({ node, save }: { node: FlatNode; save(patch: NodeVisualPatch): void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="h-9 w-9 max-sm:size-11"
          aria-label={t("mindmap.nodeStyle")}
        >
          <Palette />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <Choices
          label={t("mindmap.styleColor")}
          values={PALETTE_HUES}
          value={node.color}
          apply={(color) => save({ color: color ?? null })}
          preview={(hue) => (
            <span
              aria-hidden
              className="size-4 rounded-sm border"
              style={{
                backgroundColor: paletteVariable(hue, "fillStrong"),
                borderColor: paletteVariable(hue, "border"),
              }}
            />
          )}
        />
        <Choices
          label={t("mindmap.styleShape")}
          values={NODE_SHAPES}
          value={node.style?.shape}
          apply={(shape) => save({ style: { ...node.style, shape } })}
        />
        <Choices
          label={t("mindmap.styleFill")}
          values={NODE_FILLS}
          value={node.style?.fill}
          apply={(fill) => save({ style: { ...node.style, fill } })}
        />
        <Choices
          label={t("mindmap.styleEmphasis")}
          values={NODE_EMPHASES}
          value={node.style?.emphasis}
          apply={(emphasis) => save({ style: { ...node.style, emphasis } })}
        />
        <Choices
          label={t("mindmap.styleIcon")}
          values={VISUAL_ICONS}
          value={node.style?.icon}
          apply={(icon) => save({ style: { ...node.style, icon } })}
          preview={(icon) => {
            const Icon = MINDMAP_ICONS[icon];
            return <Icon aria-hidden />;
          }}
        />
        {node.parentId !== null && (
          <>
            <DropdownMenuSeparator />
            <Choices
              label={t("mindmap.styleEdgeLine")}
              values={EDGE_LINES}
              value={node.edgeStyle?.line}
              apply={(line) => save({ edgeStyle: { ...node.edgeStyle, line } })}
            />
            <Choices
              label={t("mindmap.styleEdgePath")}
              values={EDGE_SHAPES}
              value={node.edgeStyle?.shape}
              apply={(shape) => save({ edgeStyle: { ...node.edgeStyle, shape } })}
            />
            <Choices
              label={t("mindmap.styleEdgeWeight")}
              values={EDGE_WEIGHTS}
              value={node.edgeStyle?.weight}
              apply={(weight) => save({ edgeStyle: { ...node.edgeStyle, weight } })}
            />
            <Choices
              label={t("mindmap.styleEdgeEnds")}
              values={EDGE_ENDS}
              value={node.edgeStyle?.ends}
              apply={(ends) => save({ edgeStyle: { ...node.edgeStyle, ends } })}
            />
            <DropdownMenuCheckboxItem
              checked={node.edgeStyle?.animated ?? false}
              onCheckedChange={(animated) => save({ edgeStyle: { ...node.edgeStyle, animated } })}
            >
              {t("mindmap.styleEdgeAnimate")}
            </DropdownMenuCheckboxItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
