import type { Grade, LearningObject, PaletteHue } from "@mnemo/core";
import { Lightbulb } from "lucide-react";
import { useCallback, useMemo } from "react";
import { Button } from "@/components/ui/button";
import { useLayoutMode } from "@/hooks/use-layout-mode";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { useRendererEnv } from "../env";
import {
  ASKED_BEFORE_GRADING,
  plain,
  reviewCardStyle,
  usePracticeWeakSpots,
} from "./review-helpers";
import { GRADE_KEYS, useReviewKeys } from "./review-keys";
import { FaceBadge, MissedRow, ReviewStatus, ReviewTopBar } from "./review-parts";
import { objectSource, type ReviewSource } from "./review-source";
import { UnitAids } from "./unit-aids";
import { FaceAnswer, FacePrompt, MathAnswerBox } from "./face-body";
import { isAutoGraded } from "./unit-face";
import { SwipeReview } from "./swipe-review";
import { TutorBox } from "./tutor-box";
import { useReviewQueue, type ReviewQueue } from "./use-review-queue";
import { useTutor, type TutorControl } from "./use-tutor";

/** Review of one deck or vocab object: a centered card on desktop, a swipe stack on phone. */
export function ReviewSession({
  object,
  subjectHue,
  onClose,
}: {
  object: LearningObject;
  subjectHue?: PaletteHue | undefined;
  onClose: () => void;
}) {
  const env = useRendererEnv();
  const source = useMemo(() => objectSource(object, env.review), [object, env.review]);
  const onPractice = usePracticeWeakSpots(env.ask);
  return (
    <ReviewRunner
      title={object.title}
      source={source}
      subjectHue={() => subjectHue}
      onClose={onClose}
      onPractice={onPractice}
    />
  );
}

export interface RunnerProps {
  title: string;
  subjectHue?: (subjectId: string | undefined) => PaletteHue | undefined;
  source: ReviewSource;
  onClose: () => void;
  onPractice?: (() => void) | undefined;
  emptyText?: string;
}

/** Runs a session from any source (one object, a workspace, or everything due). */
export function ReviewRunner({
  title,
  source,
  subjectHue,
  onClose,
  onPractice,
  emptyText,
}: RunnerProps) {
  const queue = useReviewQueue(source);
  const tutor = useTutor(source.tutor);
  const phone = useLayoutMode() === "phone";
  const { close: closeTutor, ask: askTutor } = tutor;

  // Grading moves to the next card, so any explanation shown so far is closed.
  const q = useMemo<ReviewQueue>(
    () => ({
      ...queue,
      grade: (g: Grade) => {
        closeTutor();
        queue.grade(g);
      },
    }),
    [queue, closeTutor],
  );
  const current = q.current;
  const reveal = q.reveal;
  const tutorCurrent = useCallback(() => {
    if (!current || !tutor.available) return;
    reveal();
    askTutor(current, ASKED_BEFORE_GRADING);
  }, [current, tutor.available, reveal, askTutor]);

  useReviewKeys(q, onClose, true, tutor.available ? tutorCurrent : undefined);

  const props = {
    title,
    q,
    subjectHue,
    tutor,
    onTutor: tutorCurrent,
    onClose,
    onPractice,
    ...(emptyText ? { emptyText } : {}),
  };
  return phone ? <SwipeReview {...props} /> : <DesktopReview {...props} />;
}

export interface SessionViewProps {
  title: string;
  subjectHue?: RunnerProps["subjectHue"];
  q: ReviewQueue;
  tutor: TutorControl;
  onTutor: () => void;
  onClose: () => void;
  onPractice?: (() => void) | undefined;
  emptyText?: string;
}

function DesktopReview({
  title,
  subjectHue,
  q,
  tutor,
  onTutor,
  onClose,
  onPractice,
  emptyText,
}: SessionViewProps) {
  const unit = q.current;
  const ts = tutor.state;
  const forCurrent = ts && unit && ts.unit.key === unit.key ? ts : null;
  const forMissed = ts && !forCurrent ? ts : null;
  return (
    <div className="flex min-h-full flex-col px-5 py-6 sm:px-8" data-testid="review-desktop">
      <ReviewTopBar title={title} q={q} onClose={onClose} className="mx-auto w-full max-w-2xl" />
      <div className="flex flex-1 flex-col items-center justify-center py-8">
        {q.status !== "ready" || !unit ? (
          <ReviewStatus
            q={q}
            onClose={onClose}
            onPractice={onPractice}
            {...(emptyText ? { emptyText } : {})}
          />
        ) : (
          <div className="w-full max-w-2xl space-y-6">
            <article
              key={unit.key}
              className="flex min-h-80 flex-col gap-5 rounded-xl border bg-card p-8"
              style={reviewCardStyle(subjectHue?.(unit.workspaceId))}
              aria-label={t("review.card")}
            >
              <div className="flex items-center justify-between gap-3">
                <FaceBadge label={unit.face.label} />
                {unit.workspaceId && (
                  <span className="truncate text-xs text-muted-foreground">{unit.objectTitle}</span>
                )}
              </div>
              <FacePrompt unit={unit} revealed={q.revealed} />
              {q.revealed && (
                <>
                  <hr className="border-dashed" />
                  <FaceAnswer unit={unit} q={q} />
                  <UnitAids unit={unit} />
                </>
              )}
              {forCurrent && (
                <TutorBox state={forCurrent} onClose={tutor.close} onRetry={tutor.retry} />
              )}
            </article>
            {q.revealed && q.auto ? (
              <div className="flex justify-center gap-2">
                <Button
                  className="h-12 min-w-48"
                  onClick={() => q.auto && q.grade(q.auto.correct ? "good" : "again")}
                  data-testid="math-continue"
                >
                  {t("math.continue")}
                  <kbd className="ml-2 font-mono text-[11px] opacity-60">{t("math.enterKey")}</kbd>
                </Button>
                {tutor.available && !forCurrent && (
                  <TutorButton onClick={onTutor} className="h-12" />
                )}
              </div>
            ) : isAutoGraded(unit) && !q.revealed ? (
              <MathAnswerBox key={unit.key} unit={unit} q={q} />
            ) : q.revealed ? (
              <div className="space-y-3">
                <div
                  className="grid grid-cols-4 gap-2"
                  role="group"
                  aria-label={t("review.gradeGroup")}
                >
                  {GRADE_KEYS.map(({ grade, key }) => (
                    <Button
                      key={grade}
                      variant={grade === "good" ? "default" : "outline"}
                      className={cn(
                        "h-12 flex-col gap-0",
                        grade === "again" &&
                          "border-red-200 text-red-600 hover:text-red-700 dark:border-red-900 dark:text-red-400",
                      )}
                      onClick={() => q.grade(grade)}
                    >
                      <span>{t(`grade.${grade}`)}</span>
                      <kbd className="font-mono text-[11px] font-normal opacity-60">{key}</kbd>
                    </Button>
                  ))}
                </div>
                {tutor.available && !forCurrent && (
                  <div className="flex justify-center">
                    <TutorButton onClick={onTutor} />
                  </div>
                )}
              </div>
            ) : (
              <div className="flex justify-center gap-2">
                <Button variant="outline" className="h-12 min-w-48" onClick={q.reveal}>
                  {t("review.show")}
                  <kbd className="ml-2 font-mono text-[11px] text-muted-foreground">
                    {t("review.spaceKey")}
                  </kbd>
                </Button>
                {tutor.available && <TutorButton onClick={onTutor} className="h-12" />}
              </div>
            )}
            {forMissed ? (
              <TutorBox
                state={forMissed}
                onClose={tutor.close}
                onRetry={tutor.retry}
                context={plain(forMissed.unit.face.prompt)}
              />
            ) : (
              q.lastMissed &&
              tutor.available && (
                <MissedRow
                  unit={q.lastMissed}
                  onExplain={() => q.lastMissed && tutor.ask(q.lastMissed)}
                />
              )
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function TutorButton({ onClick, className }: { onClick: () => void; className?: string }) {
  return (
    <Button variant="ghost" className={cn("text-muted-foreground", className)} onClick={onClick}>
      <Lightbulb />
      {t("tutor.button")}
      <kbd className="ml-1 font-mono text-[11px] opacity-60">{t("tutor.key")}</kbd>
    </Button>
  );
}
