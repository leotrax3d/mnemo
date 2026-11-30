import {
  boxFromPoints,
  clampBox,
  reviewUnits,
  type ImageOcclusion,
  type OcclusionMask,
} from "@mnemo/core";
import { Check, Circle, Square, Trash2, X } from "lucide-react";
import { useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { t } from "@/i18n";
import { countDue } from "@/lib/due";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/stores/ui";
import { useRendererEnv } from "../env";
import { ObjectHeader, RendererPage, type HeaderInfo } from "../object-header";
import { ReviewSession } from "../review/review-session";
import { MaskShape, OcclusionCanvas } from "./occlusion-image";

type Box = Pick<OcclusionMask, "x" | "y" | "w" | "h">;
type Drag =
  | { kind: "draw"; start: { x: number; y: number }; box: Box }
  | { kind: "move"; id: string; start: { x: number; y: number }; origin: Box; box: Box }
  | { kind: "resize"; id: string; start: { x: number; y: number }; origin: Box; box: Box };

const NEW_PER_SESSION = 20;

function pointIn(e: ReactPointerEvent<Element>, svg: SVGSVGElement | null) {
  const r = (svg ?? (e.currentTarget as Element)).getBoundingClientRect();
  return {
    x: Math.min(100, Math.max(0, ((e.clientX - r.left) / r.width) * 100)),
    y: Math.min(100, Math.max(0, ((e.clientY - r.top) / r.height) * 100)),
  };
}

/** Image occlusion: draw masks on the image, confirm the agent's proposals, study them. */
export function OcclusionView({ object, header }: { object: ImageOcclusion; header: HeaderInfo }) {
  const wsId = useUiStore((s) => s.activeWorkspaceId);
  const env = useRendererEnv();
  const [studying, setStudying] = useState(false);
  const [shape, setShape] = useState<OcclusionMask["shape"]>("rect");
  const [selected, setSelected] = useState<string | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const svg = useRef<SVGSVGElement | null>(null);

  const proposed = object.masks.filter((m) => m.proposed);
  const counts = countDue(env.review.states, reviewUnits(object));
  const studyCount = counts.due + Math.min(counts.fresh, NEW_PER_SESSION);

  if (studying)
    return (
      <ReviewSession
        object={object}
        subjectHue={header.workspaceHue}
        onClose={() => setStudying(false)}
      />
    );

  const boxOf = (m: OcclusionMask): Box =>
    drag && drag.kind !== "draw" && drag.id === m.id ? drag.box : m;

  const onDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    svg.current = e.currentTarget;
    const p = pointIn(e, svg.current);
    e.currentTarget.setPointerCapture(e.pointerId);
    setSelected(null);
    setDrag({ kind: "draw", start: p, box: { x: p.x, y: p.y, w: 0, h: 0 } });
  };

  const startOn = (e: ReactPointerEvent<SVGElement>, m: OcclusionMask, kind: "move" | "resize") => {
    e.stopPropagation();
    if (e.button !== 0) return;
    const root = (e.currentTarget as SVGElement).ownerSVGElement;
    svg.current = root;
    root?.setPointerCapture(e.pointerId);
    setSelected(m.id);
    const box = { x: m.x, y: m.y, w: m.w, h: m.h };
    setDrag({ kind, id: m.id, start: pointIn(e, root), origin: box, box });
  };

  const onMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (!drag) return;
    const p = pointIn(e, svg.current);
    if (drag.kind === "draw") {
      setDrag({ ...drag, box: boxFromPoints(drag.start, p) });
    } else {
      const dx = p.x - drag.start.x;
      const dy = p.y - drag.start.y;
      const o = drag.origin;
      const box =
        drag.kind === "move"
          ? clampBox({ ...o, x: o.x + dx, y: o.y + dy })
          : clampBox({ ...o, w: o.w + dx, h: o.h + dy });
      setDrag({ ...drag, box });
    }
  };

  const onUp = () => {
    const d = drag;
    setDrag(null);
    if (!d) return;
    if (d.kind === "draw") {
      // A click (no real drag) only clears the selection.
      if (d.box.w < 1.5 || d.box.h < 1.5) return;
      void env.patch
        .add([{ shape, ...d.box, label: t("occlusion.newLabel") }])
        .then((ids) => setSelected(ids[0] ?? null));
      return;
    }
    const o = d.origin;
    if (o.x === d.box.x && o.y === d.box.y && o.w === d.box.w && o.h === d.box.h) return;
    void env.patch.update([{ id: d.id, ...d.box }]);
  };

  const remove = (m: OcclusionMask) => {
    const at = object.masks.findIndex((x) => x.id === m.id);
    if (selected === m.id) setSelected(null);
    void env.patch.remove([m.id]).then(() =>
      toast(t("occlusion.deleted"), {
        action: { label: t("common.undo"), onClick: () => void env.patch.add([m], at) },
      }),
    );
  };

  const confirm = (ids: string[]) => env.patch.update(ids.map((id) => ({ id, proposed: false })));

  return (
    <RendererPage>
      <ObjectHeader
        info={header}
        extraMeta={[
          ...(proposed.length ? [t("occlusion.proposedMeta", { n: proposed.length })] : []),
          ...(env.review.states && counts.due + counts.fresh > 0
            ? [t("deck.dueMeta", { n: studyCount })]
            : []),
        ]}
        actions={
          <>
            <ModeToggle mode={object.mode} onChange={(mode) => void setMode(env, object, mode)} />
            {proposed.length > 0 && (
              <Button variant="outline" onClick={() => void confirm(proposed.map((m) => m.id))}>
                <Check />
                {t("occlusion.confirmAll", { n: proposed.length })}
              </Button>
            )}
            {reviewUnits(object).length > 0 && (
              <Button onClick={() => setStudying(true)} disabled={studyCount === 0}>
                {studyCount ? t("deck.study", { n: studyCount }) : t("deck.caughtUp")}
              </Button>
            )}
          </>
        }
        className="mb-6"
      />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2 text-[13px] text-muted-foreground">
            <ToggleGroup
              type="single"
              variant="outline"
              size="sm"
              value={shape}
              onValueChange={(v) => v && setShape(v as OcclusionMask["shape"])}
              aria-label={t("occlusion.shape")}
            >
              <ToggleGroupItem value="rect" aria-label={t("occlusion.rect")}>
                <Square />
              </ToggleGroupItem>
              <ToggleGroupItem value="ellipse" aria-label={t("occlusion.ellipse")}>
                <Circle />
              </ToggleGroupItem>
            </ToggleGroup>
            <span>{t("occlusion.drawHint")}</span>
          </div>
          <OcclusionCanvas
            wsId={wsId}
            image={object.image}
            svgClassName="cursor-crosshair touch-none"
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
          >
            {object.masks.map((m) => {
              const box = boxOf(m);
              const isSel = selected === m.id;
              return (
                <g key={m.id} data-testid="occlusion-mask">
                  <MaskShape
                    mask={{ ...m, ...box }}
                    label={m.label}
                    onPointerDown={(e) => startOn(e, m, "move")}
                    className={cn(
                      "cursor-move",
                      m.proposed
                        ? "fill-amber-400/35 stroke-amber-500 stroke-2 [stroke-dasharray:5_3]"
                        : "fill-primary/70 stroke-primary stroke-2",
                      isSel && "fill-primary/50 stroke-[3]",
                    )}
                  />
                  {isSel && (
                    <rect
                      x={box.x + box.w - 1.2}
                      y={box.y + box.h - 1.2}
                      width={2.4}
                      height={2.4}
                      className="cursor-nwse-resize fill-background stroke-primary stroke-2"
                      vectorEffect="non-scaling-stroke"
                      onPointerDown={(e) => startOn(e, m, "resize")}
                      aria-label={t("occlusion.resize")}
                    />
                  )}
                </g>
              );
            })}
            {drag?.kind === "draw" && drag.box.w > 0 && (
              <MaskShape
                mask={{ shape, ...drag.box }}
                className="pointer-events-none fill-primary/30 stroke-primary stroke-2 [stroke-dasharray:4_3]"
              />
            )}
          </OcclusionCanvas>
        </div>
        <MaskList
          masks={object.masks}
          selected={selected}
          onSelect={setSelected}
          onRename={(m, label) => void env.patch.update([{ id: m.id, label }])}
          onHint={(m, hint) => void env.patch.update([{ id: m.id, hint }])}
          onConfirm={(m) => void confirm([m.id])}
          onRemove={remove}
        />
      </div>
    </RendererPage>
  );
}

/** The mode is an object-level setting, not an item. */
async function setMode(
  env: ReturnType<typeof useRendererEnv>,
  object: ImageOcclusion,
  mode: ImageOcclusion["mode"],
) {
  if (mode === object.mode) return;
  await env.patchObject({ mode }).catch(() => undefined);
}

function ModeToggle({
  mode,
  onChange,
}: {
  mode: ImageOcclusion["mode"];
  onChange: (mode: ImageOcclusion["mode"]) => void;
}) {
  return (
    <ToggleGroup
      type="single"
      variant="outline"
      value={mode}
      onValueChange={(v) => v && onChange(v as ImageOcclusion["mode"])}
      aria-label={t("occlusion.mode")}
    >
      <ToggleGroupItem value="hide_one" className="px-3">
        {t("occlusion.hideOne")}
      </ToggleGroupItem>
      <ToggleGroupItem value="hide_all" className="px-3">
        {t("occlusion.hideAll")}
      </ToggleGroupItem>
    </ToggleGroup>
  );
}

function MaskList({
  masks,
  selected,
  onSelect,
  onRename,
  onHint,
  onConfirm,
  onRemove,
}: {
  masks: OcclusionMask[];
  selected: string | null;
  onSelect: (id: string) => void;
  onRename: (m: OcclusionMask, label: string) => void;
  onHint: (m: OcclusionMask, hint: string) => void;
  onConfirm: (m: OcclusionMask) => void;
  onRemove: (m: OcclusionMask) => void;
}) {
  if (masks.length === 0) {
    return (
      <p className="rounded-xl border border-dashed p-5 text-[13px] text-muted-foreground">
        {t("occlusion.empty")}
      </p>
    );
  }
  return (
    <ul className="space-y-2" aria-label={t("occlusion.masks")}>
      {masks.map((m, i) => (
        <li
          key={m.id}
          className={cn(
            "space-y-2 rounded-xl border bg-card p-3",
            selected === m.id && "border-primary",
          )}
          onFocus={() => onSelect(m.id)}
          data-testid="mask-row"
        >
          <div className="flex items-center gap-2">
            <span className="w-5 text-xs text-muted-foreground tabular-nums">{i + 1}</span>
            <EditableText
              value={m.label}
              label={t("occlusion.label")}
              onCommit={(v) => v && onRename(m, v)}
              className="h-8 flex-1"
            />
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t("occlusion.delete")}
              onClick={() => onRemove(m)}
            >
              <Trash2 />
            </Button>
          </div>
          <EditableText
            value={m.hint ?? ""}
            label={t("occlusion.hint")}
            placeholder={t("occlusion.hintPlaceholder")}
            onCommit={(v) => onHint(m, v)}
            className="h-8 text-[13px]"
          />
          {m.proposed && (
            <div className="flex items-center gap-2">
              <Badge variant="secondary" className="font-normal">
                {t("occlusion.proposed")}
              </Badge>
              <Button size="sm" variant="outline" className="ml-auto" onClick={() => onConfirm(m)}>
                <Check />
                {t("occlusion.confirm")}
              </Button>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={t("occlusion.discard")}
                onClick={() => onRemove(m)}
              >
                <X />
              </Button>
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

/** An input that saves on blur or Enter and resets on Escape. */
function EditableText({
  value,
  label,
  placeholder,
  onCommit,
  className,
}: {
  value: string;
  label: string;
  placeholder?: string;
  onCommit: (v: string) => void;
  className?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? value;
  const commit = () => {
    if (draft !== null && draft.trim() !== value) onCommit(draft.trim());
    setDraft(null);
  };
  return (
    <Input
      value={shown}
      aria-label={label}
      placeholder={placeholder}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        if (e.key === "Escape") setDraft(null);
      }}
      className={className}
    />
  );
}
