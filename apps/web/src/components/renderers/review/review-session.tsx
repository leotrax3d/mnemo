import type { Grade, LearningObject } from "@mnemo/core";
import { Lightbulb } from "lucide-react";
import { useCallback, useMemo } from "react";
import { toast } from "sonner";
import { Markdown } from "@/components/markdown/markdown";
import { Button } from "@/components/ui/button";
import { useLayoutMode } from "@/hooks/use-layout-mode";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { useRendererEnv, type AgentRequest } from "../env";
import { GRADE_KEYS, useReviewKeys } from "./review-keys";
import { FaceBadge, MissedRow, ReviewStatus, ReviewTopBar } from "./review-parts";
import { objectSource, type ReviewSource } from "./review-source";
import { SwipeReview } from "./swipe-review";
import { TutorBox } from "./tutor-box";
import { useReviewQueue, type ReviewQueue } from "./use-review-queue";
import { useTutor, type TutorControl } from "./use-tutor";

/** Learner's answer sent with a Tutor request made before grading. */
export const ASKED_BEFORE_GRADING = "not sure yet (asked for help)";

/** Review of one deck or vocab object: a centered card on desktop, a swipe stack on phone. */
export function ReviewSession({
  object,
  onClose,
}: {
  object: LearningObject;
  onClose: () => void;
}) {
  const env = useRendererEnv();
  const source = useMemo(() => objectSource(object, env.review), [object, env.review]);
  const onPractice = usePracticeWeakSpots(env.ask);
  return (
    <ReviewRunner title={object.title} source={source} onClose={onClose} onPractice={onPractice} />
  );
}

/** "Practice weak spots" for the session summary: asks the agent via the MCP prompt. */
export function usePracticeWeakSpots(
  ask: ((req: AgentRequest) => Promise<boolean>) | null,
): (() => void) | undefined {
  return useMemo(
    () =>
      ask
        ? () =>
            void ask({ text: "", action: "practice-weak-spots" }).then(
              (ok) => ok && toast(t("review.practiceSent")),
            )
        : undefined,
    [ask],
  );
}

export interface RunnerProps {
  title: string;
  source: ReviewSource;
  onClose: () => void;
  onPractice?: (() => void) | undefined;
  emptyText?: string;
}

/** Runs a session from any source (one object, a workspace, or everything due). */
export function ReviewRunner({ title, source, onClose, onPractice, emptyText }: RunnerProps) {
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
  q: ReviewQueue;
  tutor: TutorControl;
  onTutor: () => void;
  onClose: () => void;
  onPractice?: (() => void) | undefined;
  emptyText?: string;
}

function DesktopReview({
  title,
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
              aria-label={t("review.card")}
            >
              <div className="flex items-center justify-between gap-3">
                <FaceBadge label={unit.face.label} />
                {unit.workspaceId && (
                  <span className="truncate text-xs text-muted-foreground">{unit.objectTitle}</span>
                )}
              </div>
              <Markdown size="card">{unit.face.prompt}</Markdown>
              {q.revealed && (
                <>
                  <hr className="border-dashed" />
                  <div data-testid="review-answer">
                    <Markdown className="text-muted-foreground">{unit.face.answer}</Markdown>
                  </div>
                </>
              )}
              {forCurrent && (
                <TutorBox state={forCurrent} onClose={tutor.close} onRetry={tutor.retry} />
              )}
            </article>
            {q.revealed ? (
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

/** Prompt text without Markdown marks, for one-line contexts. */
export function plain(md: string): string {
  return md
    .replace(/[*_`$>#]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}
