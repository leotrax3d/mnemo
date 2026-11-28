import { checkMathAnswer, formatNumber } from "@mnemo/core";
import { CircleCheck, CircleX } from "lucide-react";
import { useState } from "react";
import { Markdown } from "@/components/markdown/markdown";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/stores/ui";
import { OcclusionFace } from "../occlusion/occlusion-image";
import type { QueueUnit, ReviewQueue } from "./use-review-queue";

/** The question side of any unit: Markdown, an occluded image, or a generated math problem. */
export function FacePrompt({ unit, revealed }: { unit: QueueUnit; revealed: boolean }) {
  const activeWs = useUiStore((s) => s.activeWorkspaceId);
  const custom = unit.face.custom;
  if (custom?.kind === "occlusion") {
    return (
      <OcclusionFace
        wsId={unit.workspaceId ?? activeWs}
        object={custom.object}
        maskId={custom.maskId}
        revealed={revealed}
      />
    );
  }
  return <Markdown size="card">{unit.face.prompt}</Markdown>;
}

/** The answer side shown after reveal. */
export function FaceAnswer({ unit, q }: { unit: QueueUnit; q: ReviewQueue }) {
  const custom = unit.face.custom;
  if (custom?.kind === "math") {
    const shown = `${formatNumber(custom.answer, custom.template.decimals)}${custom.template.unit ? ` ${custom.template.unit}` : ""}`;
    const ok = q.auto?.correct ?? false;
    return (
      <div className="space-y-3" data-testid="review-answer">
        <p
          className={cn(
            "flex items-center gap-2 text-[15px] font-medium",
            ok ? "text-emerald-700 dark:text-emerald-400" : "text-red-600 dark:text-red-400",
          )}
          data-testid="math-result"
        >
          {ok ? <CircleCheck className="size-4" /> : <CircleX className="size-4" />}
          {ok ? t("math.correct") : t("math.wrong", { given: q.auto?.given || "—" })}
        </p>
        <p className="text-[15px]">
          {t("math.answerIs")} <span className="font-semibold tabular-nums">{shown}</span>
        </p>
        {unit.face.answer && (
          <Markdown className="text-muted-foreground">{unit.face.answer}</Markdown>
        )}
      </div>
    );
  }
  return (
    <div data-testid="review-answer">
      <Markdown className="text-muted-foreground">{unit.face.answer}</Markdown>
    </div>
  );
}

/** Answer box of a math unit: Enter checks; the result grades the unit automatically. */
export function MathAnswerBox({ unit, q }: { unit: QueueUnit; q: ReviewQueue }) {
  const [value, setValue] = useState("");
  const custom = unit.face.custom;
  if (custom?.kind !== "math") return null;
  const check = () => {
    if (!value.trim()) return;
    const res = checkMathAnswer(custom.template, custom.answer, value);
    q.revealWith({ correct: res.correct, given: value.trim() });
  };
  return (
    <form
      className="flex gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        check();
      }}
    >
      <Input
        value={value}
        onChange={(e) => setValue(e.target.value)}
        inputMode="decimal"
        autoComplete="off"
        autoFocus
        aria-label={t("math.yourAnswer")}
        placeholder={
          custom.template.unit
            ? t("math.placeholderUnit", { unit: custom.template.unit })
            : t("math.placeholder")
        }
        className="h-12 text-base"
        data-testid="math-input"
      />
      <Button type="submit" className="h-12" disabled={!value.trim()}>
        {t("math.check")}
      </Button>
    </form>
  );
}
