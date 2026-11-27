import type { Animation } from "@mnemo/core";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { ChevronLeft, ChevronRight, Clapperboard, Pause, Play, RotateCcw } from "lucide-react";
import { useEffect, useState } from "react";
import { EmptyState } from "@/components/empty-state";
import { Markdown } from "@/components/markdown/markdown";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { ObjectHeader, RendererPage, type HeaderInfo } from "../object-header";
import { SceneView } from "./scene-view";

/** How long a step stays on screen while playing: longer text, longer step. */
function stepDuration(text: string): number {
  return Math.min(7000, 2500 + text.length * 25);
}

/** Step player: scene, text, play/pause, scrubber and step dots. */
export function AnimationView({ object, header }: { object: Animation; header: HeaderInfo }) {
  const reduce = useReducedMotion();
  const steps = object.steps;
  const [rawAt, setAt] = useState(0);
  const [play, setPlaying] = useState(false);
  const at = Math.min(rawAt, Math.max(0, steps.length - 1));
  const step = steps[at];
  const last = at >= steps.length - 1;
  // Playback stops by itself on the last step.
  const playing = play && !last;

  useEffect(() => {
    if (!playing || !step) return;
    const timer = setTimeout(() => setAt(at + 1), stepDuration(step.text));
    return () => clearTimeout(timer);
  }, [playing, at, step]);

  if (!step) {
    return (
      <RendererPage>
        <ObjectHeader info={header} className="mb-8" />
        <EmptyState
          icon={Clapperboard}
          title={t("animation.emptyTitle")}
          description={t("animation.emptyBody")}
        />
      </RendererPage>
    );
  }

  const go = (i: number) => setAt(Math.max(0, Math.min(steps.length - 1, i)));
  const togglePlay = () => {
    if (!playing && last) setAt(0);
    setPlaying(!playing);
  };
  // The scene of the nearest step at or before this one (steps without a scene keep the picture).
  const scene = steps
    .slice(0, at + 1)
    .reverse()
    .find((s) => s.scene)?.scene;

  return (
    <RendererPage>
      <ObjectHeader
        info={header}
        extraMeta={[t(`animation.kind.${object.kind}`)]}
        className="mb-8"
      />
      <div
        className="mx-auto max-w-3xl space-y-5 outline-none"
        tabIndex={-1}
        onKeyDown={(e) => {
          if ((e.target as HTMLElement).closest("[role=slider]")) return;
          if (e.key === "ArrowRight") go(at + 1);
          else if (e.key === "ArrowLeft") go(at - 1);
          else return;
          e.preventDefault();
        }}
        data-testid="animation-player"
      >
        <div className="overflow-hidden rounded-xl border bg-card">
          {scene ? (
            <SceneView scene={scene} label={step.title} className="p-2 sm:p-4" />
          ) : (
            <div className="flex aspect-video items-center justify-center">
              <span className="text-6xl font-semibold tracking-tight text-muted-foreground/40 tabular-nums">
                {at + 1}
              </span>
            </div>
          )}
        </div>

        <div className="min-h-24" aria-live="polite">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={step.id}
              initial={{ opacity: 0, y: reduce ? 0 : 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: reduce ? 0 : -6 }}
              transition={{ duration: reduce ? 0 : 0.25, ease: "easeOut" }}
              className="space-y-1.5"
            >
              <p className="text-xs text-muted-foreground tabular-nums">
                {t("animation.stepOf", { n: at + 1, total: steps.length })}
              </p>
              <h2 className="text-lg" data-testid="step-title">
                {step.title}
              </h2>
              {step.text && <Markdown className="text-muted-foreground">{step.text}</Markdown>}
            </motion.div>
          </AnimatePresence>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="icon"
            className="size-10"
            aria-label={t("animation.prev")}
            onClick={() => go(at - 1)}
            disabled={at === 0}
          >
            <ChevronLeft />
          </Button>
          <Button
            size="icon"
            className="size-10"
            aria-label={
              playing ? t("animation.pause") : last ? t("animation.replay") : t("animation.play")
            }
            onClick={togglePlay}
          >
            {playing ? <Pause /> : last ? <RotateCcw /> : <Play />}
          </Button>
          <Button
            variant="outline"
            size="icon"
            className="size-10"
            aria-label={t("animation.next")}
            onClick={() => go(at + 1)}
            disabled={last}
          >
            <ChevronRight />
          </Button>
          <Slider
            className="mx-2 flex-1"
            min={0}
            max={Math.max(1, steps.length - 1)}
            step={1}
            value={[at]}
            disabled={steps.length < 2}
            onValueChange={([v]) => {
              setPlaying(false);
              go(v ?? 0);
            }}
            aria-label={t("animation.scrubber")}
          />
          <span className="w-12 text-right text-[13px] text-muted-foreground tabular-nums">
            {at + 1} / {steps.length}
          </span>
        </div>

        <StepDots
          kind={object.kind}
          titles={steps.map((s) => s.title)}
          at={at}
          onPick={(i) => {
            setPlaying(false);
            go(i);
          }}
        />
      </div>
    </RendererPage>
  );
}

function StepDots({
  kind,
  titles,
  at,
  onPick,
}: {
  kind: Animation["kind"];
  titles: string[];
  at: number;
  onPick: (i: number) => void;
}) {
  if (kind === "timeline") {
    return (
      <ol className="relative flex gap-0 overflow-x-auto pb-1" aria-label={t("animation.steps")}>
        {titles.map((title, i) => (
          <li key={i} className="relative min-w-28 flex-1">
            <div className="absolute top-[11px] right-0 left-0 h-px bg-border" aria-hidden />
            <button
              type="button"
              onClick={() => onPick(i)}
              aria-current={i === at ? "step" : undefined}
              className="group relative flex w-full flex-col items-start gap-2 rounded-md px-1 py-1 text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
            >
              <span
                className={cn(
                  "size-3.5 rounded-full border-2 bg-background transition-colors",
                  i <= at ? "border-foreground" : "border-border",
                  i === at && "bg-foreground",
                )}
              />
              <span
                className={cn(
                  "line-clamp-2 text-xs",
                  i === at
                    ? "text-foreground"
                    : "text-muted-foreground group-hover:text-foreground",
                )}
              >
                {title}
              </span>
            </button>
          </li>
        ))}
      </ol>
    );
  }
  return (
    <ol className="flex flex-wrap justify-center gap-1" aria-label={t("animation.steps")}>
      {titles.map((title, i) => (
        <li key={i}>
          <button
            type="button"
            onClick={() => onPick(i)}
            aria-label={t("animation.goTo", { n: i + 1, title })}
            aria-current={i === at ? "step" : undefined}
            className="flex size-7 items-center justify-center rounded-full outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            {kind === "process" ? (
              <span
                className={cn(
                  "flex size-6 items-center justify-center rounded-full border text-[11px] tabular-nums transition-colors",
                  i === at
                    ? "border-foreground bg-foreground text-background"
                    : i < at
                      ? "border-foreground/50 text-foreground"
                      : "text-muted-foreground",
                )}
              >
                {i + 1}
              </span>
            ) : (
              <span
                className={cn(
                  "rounded-full transition-all",
                  i === at ? "h-2 w-5 bg-foreground" : "size-2 bg-border hover:bg-muted-foreground",
                )}
              />
            )}
          </button>
        </li>
      ))}
    </ol>
  );
}
