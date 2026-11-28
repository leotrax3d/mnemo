import { maskStates, type ImageOcclusion, type MaskState, type OcclusionMask } from "@mnemo/core";
import { ImageOff } from "lucide-react";
import { useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { t } from "@/i18n";
import { assetSrc } from "@/lib/assets";
import { cn } from "@/lib/utils";

/**
 * The image with an SVG overlay in percent coordinates (viewBox 0 0 100 100, stretched to the
 * image), so masks line up at any size.
 */
export function OcclusionCanvas({
  wsId,
  image,
  children,
  className,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  svgClassName,
}: {
  wsId: string | null | undefined;
  image: ImageOcclusion["image"];
  children?: ReactNode;
  className?: string;
  svgClassName?: string;
  onPointerDown?: (e: ReactPointerEvent<SVGSVGElement>) => void;
  onPointerMove?: (e: ReactPointerEvent<SVGSVGElement>) => void;
  onPointerUp?: (e: ReactPointerEvent<SVGSVGElement>) => void;
}) {
  const [failed, setFailed] = useState(false);
  const ratio = image.width && image.height ? `${image.width} / ${image.height}` : undefined;
  if (failed) {
    return (
      <div
        className={cn(
          "flex aspect-video items-center justify-center gap-2 rounded-lg border border-dashed text-sm text-muted-foreground",
          className,
        )}
      >
        <ImageOff className="size-4" />
        {t("occlusion.imageMissing")}
      </div>
    );
  }
  return (
    <div
      className={cn("relative w-full overflow-hidden rounded-lg border bg-muted/30", className)}
      style={ratio ? { aspectRatio: ratio } : undefined}
    >
      <img
        src={assetSrc(wsId, image.asset)}
        alt={image.alt ?? ""}
        className="block h-full w-full object-fill select-none"
        draggable={false}
        onError={() => setFailed(true)}
      />
      <svg
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        className={cn("absolute inset-0 h-full w-full", svgClassName)}
        data-testid="occlusion-svg"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        {children}
      </svg>
    </div>
  );
}

/** One mask as an SVG shape. Strokes don't scale with the stretched viewBox. */
export function MaskShape({
  mask,
  className,
  onPointerDown,
  label,
}: {
  mask: Pick<OcclusionMask, "shape" | "x" | "y" | "w" | "h">;
  className?: string;
  onPointerDown?: (e: ReactPointerEvent<SVGElement>) => void;
  label?: string;
}) {
  const common = {
    className,
    vectorEffect: "non-scaling-stroke" as const,
    onPointerDown,
    ...(label ? { "aria-label": label } : {}),
  };
  return mask.shape === "ellipse" ? (
    <ellipse
      cx={mask.x + mask.w / 2}
      cy={mask.y + mask.h / 2}
      rx={mask.w / 2}
      ry={mask.h / 2}
      {...common}
    />
  ) : (
    <rect x={mask.x} y={mask.y} width={mask.w} height={mask.h} rx={0.6} {...common} />
  );
}

const STATE_CLASS: Record<MaskState, string> = {
  target: "fill-primary stroke-primary stroke-2",
  covered: "fill-muted-foreground/80 stroke-background stroke-1",
  answer: "fill-transparent stroke-primary stroke-[3] [stroke-dasharray:6_4]",
  hidden: "hidden",
};

/** A review card's image: masks hidden or covered as the mode says, the target marked. */
export function OcclusionFace({
  wsId,
  object,
  maskId,
  revealed,
}: {
  wsId: string | null | undefined;
  object: Pick<ImageOcclusion, "image" | "mode" | "masks">;
  maskId: string;
  revealed: boolean;
}) {
  const states = maskStates(object, maskId, revealed);
  return (
    <div className="space-y-3" data-testid="occlusion-face">
      <OcclusionCanvas wsId={wsId} image={object.image} className="max-h-[52vh]">
        {states.map(({ mask, state }) => (
          <MaskShape
            key={mask.id}
            mask={mask}
            className={STATE_CLASS[state]}
            {...(state === "target" ? { label: t("occlusion.hiddenMask") } : {})}
          />
        ))}
      </OcclusionCanvas>
    </div>
  );
}
