import type { PaletteHue } from "@mnemo/core";
import { UnitAids } from "./unit-aids";
import { FaceAnswer, FacePrompt, MathAnswerBox } from "./face-body";
import { isAutoGraded } from "./unit-face";
import { animate, motion, useMotionValue, useReducedMotion, useTransform } from "framer-motion";
import { ArrowLeft, ArrowRight, Lightbulb } from "lucide-react";
import { useImperativeHandle, useRef, type ReactNode, type Ref } from "react";
import type { SessionViewProps } from "./review-session";
import { TutorBox } from "./tutor-box";
import { Markdown } from "@/components/markdown/markdown";
import { Button } from "@/components/ui/button";
import { t } from "@/i18n";
import { reviewCardStyle } from "./review-helpers";
import { FaceBadge, ReviewStatus, ReviewTopBar } from "./review-parts";
import type { QueueUnit, ReviewQueue } from "./use-review-queue";

/** DESIGN.md: a swipe past ±120 px grades; left = Again, right = Good. */
export const SWIPE_THRESHOLD = 120;
const FLY_MS = 300;

interface TopCardHandle {
  fly(dir: -1 | 1): void;
}

/** Phone review: a Framer Motion swipe stack with buttons as fallback. */
export function SwipeReview({
  tutor,
  onTutor,
  onPractice,
  emptyText,
  subjectHue,
  title,
  q,
  onClose,
}: SessionViewProps & {
  title: string;
  q: ReviewQueue;
  onClose: () => void;
}) {
  const top = useRef<TopCardHandle>(null);
  const unit = q.current;
  const ready = q.status === "ready" && unit;
  const auto = isAutoGraded(unit);

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-sidebar px-5 pt-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]"
      role="dialog"
      aria-modal="true"
      aria-label={t("review.title")}
      data-testid="review-swipe"
    >
      <ReviewTopBar title={title} q={q} onClose={onClose} />
      <div className="relative flex min-h-0 flex-1 items-center justify-center py-6">
        {ready ? (
          <div className="relative h-[min(480px,100%)] w-full max-w-[350px]">
            {q.upcoming
              .map((u, i) => (
                <BehindCard key={u.key} unit={u} depth={i + 1} hue={subjectHue?.(u.workspaceId)} />
              ))
              .reverse()}
            <TopCard
              key={unit.key}
              ref={top}
              unit={unit}
              hue={subjectHue?.(unit.workspaceId)}
              revealed={q.revealed}
              onReveal={q.reveal}
              q={q}
              onSwiped={(dir) => q.grade(dir > 0 ? "good" : "again")}
              extra={
                tutor.state ? (
                  <TutorBox state={tutor.state} onClose={tutor.close} onRetry={tutor.retry} />
                ) : null
              }
            />
          </div>
        ) : (
          <ReviewStatus
            q={q}
            onClose={onClose}
            onPractice={onPractice}
            {...(emptyText ? { emptyText } : {})}
          />
        )}
      </div>
      {ready && auto && q.revealed && q.auto && (
        <Button
          className="h-14 w-full rounded-xl text-base"
          onClick={() => q.auto && top.current?.fly(q.auto.correct ? 1 : -1)}
          data-testid="math-continue"
        >
          {t("math.continue")}
        </Button>
      )}
      {ready && !auto && (
        <div className="space-y-3">
          <div className="flex justify-between px-1 text-[13px] text-muted-foreground" aria-hidden>
            <span className="flex items-center gap-1">
              <ArrowLeft className="size-3.5" />
              {t("review.swipeAgain")}
            </span>
            <span className="flex items-center gap-1">
              {t("review.swipeGood")}
              <ArrowRight className="size-3.5" />
            </span>
          </div>
          <div className="flex gap-3">
            <Button
              variant="outline"
              className="h-14 flex-1 rounded-xl border-red-200 text-base text-red-600 hover:text-red-700 dark:border-red-900 dark:text-red-400"
              onClick={() => top.current?.fly(-1)}
            >
              {t("grade.again")}
            </Button>
            <Button
              variant="outline"
              className="size-14 rounded-xl"
              disabled={!tutor.available}
              onClick={onTutor}
              aria-label={tutor.available ? t("tutor.button") : t("tutor.unavailable")}
              title={tutor.available ? t("tutor.button") : t("tutor.unavailable")}
            >
              <Lightbulb className="size-5" />
            </Button>
            <Button
              className="h-14 flex-1 rounded-xl text-base"
              onClick={() => top.current?.fly(1)}
            >
              {t("review.gotIt")}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

const CARD =
  "absolute inset-0 flex flex-col gap-5 overflow-hidden rounded-2xl border bg-card p-7 text-card-foreground";

function BehindCard({
  unit,
  depth,
  hue,
}: {
  unit: QueueUnit;
  depth: number;
  hue: PaletteHue | undefined;
}) {
  const reduce = useReducedMotion();
  return (
    <motion.div
      className={CARD}
      style={reviewCardStyle(hue)}
      initial={false}
      animate={{ scale: depth === 1 ? 0.97 : 0.94, y: depth * 12 }}
      transition={{ duration: reduce ? 0 : 0.25, ease: "easeOut" }}
      aria-hidden
    >
      <FaceBadge label={unit.face.label} />
      <div className="opacity-0">
        <Markdown size="card">{unit.face.prompt}</Markdown>
      </div>
    </motion.div>
  );
}

function TopCard({
  unit,
  hue,
  revealed,
  onReveal,
  onSwiped,
  extra,
  q,
  ref,
}: {
  q: ReviewQueue;
  unit: QueueUnit;
  hue: PaletteHue | undefined;
  revealed: boolean;
  onReveal: () => void;
  onSwiped: (dir: -1 | 1) => void;
  extra: ReactNode;
  ref: Ref<TopCardHandle>;
}) {
  const reduce = useReducedMotion();
  const x = useMotionValue(0);
  const rotate = useTransform(x, [-240, 0, 240], [-14, 0, 14]);
  const againOpacity = useTransform(x, [-SWIPE_THRESHOLD, -24], [1, 0]);
  const goodOpacity = useTransform(x, [24, SWIPE_THRESHOLD], [0, 1]);
  const flying = useRef(false);

  const fly = (dir: -1 | 1) => {
    if (flying.current) return;
    flying.current = true;
    if (reduce) {
      onSwiped(dir);
      return;
    }
    const width = typeof window === "undefined" ? 400 : window.innerWidth;
    void animate(x, dir * (width + 200), { duration: FLY_MS / 1000, ease: "easeOut" }).then(() =>
      onSwiped(dir),
    );
  };
  useImperativeHandle(ref, () => ({ fly }));
  // Auto-graded units (math) can't be swiped: the computed result grades them.
  const auto = isAutoGraded(unit);

  return (
    <motion.article
      className={`${CARD} cursor-grab touch-pan-y shadow-lg shadow-black/5 active:cursor-grabbing`}
      style={{ ...reviewCardStyle(hue), x, rotate }}
      drag={auto ? false : "x"}
      dragElastic={0.9}
      dragMomentum={false}
      dragSnapToOrigin
      onDragEnd={(_e: unknown, info: { offset: { x: number } }) => {
        if (info.offset.x > SWIPE_THRESHOLD) fly(1);
        else if (info.offset.x < -SWIPE_THRESHOLD) fly(-1);
      }}
      initial={false}
      aria-label={t("review.card")}
      data-testid="swipe-card"
    >
      <motion.span
        style={{ opacity: againOpacity }}
        className="pointer-events-none absolute top-6 right-6 rounded-md border border-red-200 px-2 py-0.5 text-xs font-medium text-red-600 dark:border-red-900 dark:text-red-400"
        aria-hidden
      >
        {t("grade.again")}
      </motion.span>
      <motion.span
        style={{ opacity: goodOpacity }}
        className="pointer-events-none absolute top-6 right-6 rounded-md border border-emerald-200 px-2 py-0.5 text-xs font-medium text-emerald-700 dark:border-emerald-900 dark:text-emerald-400"
        aria-hidden
      >
        {t("review.gotIt")}
      </motion.span>
      <FaceBadge label={unit.face.label} />
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto">
        <FacePrompt unit={unit} revealed={revealed} />
        {revealed && (
          <>
            <hr className="border-dashed" />
            <FaceAnswer unit={unit} q={q} />
            <UnitAids unit={unit} />
          </>
        )}
      </div>
      {extra}
      {auto && !revealed && <MathAnswerBox unit={unit} q={q} />}
      {!revealed && !auto && (
        <Button
          variant="outline"
          className="h-12 w-full shrink-0 rounded-xl bg-muted/40 text-base"
          onClick={onReveal}
        >
          {t("review.tapReveal")}
        </Button>
      )}
    </motion.article>
  );
}
