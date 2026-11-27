import type { LearningObject } from "@mnemo/core";
import { Markdown } from "@/components/markdown/markdown";
import { Button } from "@/components/ui/button";
import { useLayoutMode } from "@/hooks/use-layout-mode";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { useRendererEnv } from "../env";
import { GRADE_KEYS, useReviewKeys } from "./review-keys";
import { FaceBadge, ReviewStatus, ReviewTopBar } from "./review-parts";
import { SwipeReview } from "./swipe-review";
import { useReviewQueue, type ReviewQueue } from "./use-review-queue";

/** Review of one deck or vocab object: a centered card on desktop, a swipe stack on phone. */
export function ReviewSession({
  object,
  onClose,
}: {
  object: LearningObject;
  onClose: () => void;
}) {
  const env = useRendererEnv();
  const q = useReviewQueue(object, env.review);
  const phone = useLayoutMode() === "phone";
  useReviewKeys(q, onClose);
  if (phone) return <SwipeReview title={object.title} q={q} onClose={onClose} />;
  return <DesktopReview title={object.title} q={q} onClose={onClose} />;
}

function DesktopReview({
  title,
  q,
  onClose,
}: {
  title: string;
  q: ReviewQueue;
  onClose: () => void;
}) {
  const unit = q.current;
  return (
    <div className="flex min-h-full flex-col px-5 py-6 sm:px-8" data-testid="review-desktop">
      <ReviewTopBar title={title} q={q} onClose={onClose} className="mx-auto w-full max-w-2xl" />
      <div className="flex flex-1 flex-col items-center justify-center py-8">
        {q.status !== "ready" || !unit ? (
          <ReviewStatus q={q} onClose={onClose} />
        ) : (
          <div className="w-full max-w-2xl space-y-6">
            <article
              key={unit.key}
              className="flex min-h-80 flex-col gap-5 rounded-xl border bg-card p-8"
              aria-label={t("review.card")}
            >
              <FaceBadge label={unit.face.label} />
              <Markdown size="card">{unit.face.prompt}</Markdown>
              {q.revealed && (
                <>
                  <hr className="border-dashed" />
                  <div data-testid="review-answer">
                    <Markdown className="text-muted-foreground">{unit.face.answer}</Markdown>
                  </div>
                </>
              )}
            </article>
            {q.revealed ? (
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
            ) : (
              <div className="flex justify-center">
                <Button variant="outline" className="h-12 min-w-48" onClick={q.reveal}>
                  {t("review.show")}
                  <kbd className="ml-2 font-mono text-[11px] text-muted-foreground">
                    {t("review.spaceKey")}
                  </kbd>
                </Button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
