import { reviewUnits, type Vocab } from "@mnemo/core";
import { Check, CircleAlert, CircleCheck, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/empty-state";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { t } from "@/i18n";
import { matchAnswer, type MatchResult } from "@/lib/match";
import { cn } from "@/lib/utils";
import { useRendererEnv } from "../env";
import { ConfusedWith } from "@/components/study/learning-aids";
import { reportConfusion } from "@/lib/confusions";
import { useUiStore } from "@/stores/ui";
import { buildTrainerItems, gradeForMatch, shuffle, type TrainerItem } from "./trainer-session";

type Mode = "type" | "choice";
type Feedback = { correct: boolean; match?: MatchResult; picked?: string };

/** Vocab trainer: typed answers (tolerant matching) or multiple choice, both directions. */
export function VocabTrainer({ object, onClose }: { object: Vocab; onClose: () => void }) {
  const env = useRendererEnv();
  const [mode, setMode] = useState<Mode>("type");
  const [items, setItems] = useState<TrainerItem[] | null>(null);
  /** Free practice (nothing due): answers aren't graded. */
  const [practice, setPractice] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [index, setIndex] = useState(0);
  const [answer, setAnswer] = useState("");
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  /** The other item a wrong answer belongs to (confusion detection). */
  const [other, setOther] = useState<string | null>(null);
  const wsId = useUiStore((s) => s.activeWorkspaceId);
  const [correct, setCorrect] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const { queue, grade } = env.review;

  const load = useCallback(
    (free: boolean) => {
      const units = free
        ? Promise.resolve(shuffle(reviewUnits(object)))
        : queue().then((q) => q.filter((u) => u.objectId === object.id));
      units.then(
        (list) => setItems(buildTrainerItems(object, list)),
        (e: unknown) => setError((e as Error).message),
      );
    },
    [object, queue],
  );

  /** Restart: free practice over every word, or the due queue. */
  const start = (free: boolean) => {
    setItems(null);
    setIndex(0);
    setCorrect(0);
    setFeedback(null);
    setAnswer("");
    setPractice(free);
    load(free);
  };

  useEffect(() => {
    load(false);
    // Load once; later edits don't restart the session.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const item = items?.[index];
  useEffect(() => {
    if (feedback) next.current?.focus();
    else input.current?.focus();
  }, [feedback, index, mode]);

  const submit = (picked?: string) => {
    if (!item || feedback) return;
    let fb: Feedback;
    if (picked !== undefined) {
      fb = { correct: picked === item.expected, picked };
    } else {
      if (!answer.trim()) return;
      const match = matchAnswer(answer, item.expected, item.answerLang);
      fb = { correct: match.correct, match };
      if (!match.correct && wsId)
        void reportConfusion(wsId, {
          objectId: object.id,
          itemId: item.itemId,
          direction: item.direction,
          given: answer,
        }).then((r) => setOther(r?.match?.label ?? null));
    }
    setFeedback(fb);
    if (fb.correct) setCorrect((c) => c + 1);
    if (!practice) {
      const g = fb.match ? gradeForMatch(fb.match.kind) : fb.correct ? "good" : "again";
      grade({ itemId: item.itemId, direction: item.direction, grade: g }).catch((e: unknown) =>
        toast.error((e as Error).message),
      );
    }
  };

  const advance = () => {
    setOther(null);
    setFeedback(null);
    setAnswer("");
    setIndex((i) => i + 1);
  };

  const total = items?.length ?? 0;

  return (
    <div
      className="mx-auto flex min-h-full w-full max-w-xl flex-col px-5 py-6 sm:py-8"
      data-testid="vocab-trainer"
    >
      <div className="mb-8 flex items-center gap-4">
        <Button
          variant="outline"
          size="icon"
          className="size-11 shrink-0 rounded-xl"
          aria-label={t("review.close")}
          onClick={onClose}
        >
          <X />
        </Button>
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex justify-between gap-3 text-[13px] text-muted-foreground">
            <span className="truncate">
              {object.title}
              {practice && ` · ${t("vocab.freePractice")}`}
            </span>
            {total > 0 && (
              <span className="tabular-nums">
                {Math.min(index + 1, total)} / {total}
              </span>
            )}
          </div>
          <Progress
            value={total ? (index / total) * 100 : 0}
            className="h-1"
            aria-label={t("review.progress")}
          />
        </div>
      </div>

      <ToggleGroup
        type="single"
        variant="outline"
        size="sm"
        value={mode}
        onValueChange={(v) => v && setMode(v as Mode)}
        className="mb-6 self-center"
        aria-label={t("vocab.mode")}
      >
        <ToggleGroupItem value="type" className="px-4">
          {t("vocab.modeType")}
        </ToggleGroupItem>
        <ToggleGroupItem value="choice" className="px-4">
          {t("vocab.modeChoice")}
        </ToggleGroupItem>
      </ToggleGroup>

      {error ? (
        <EmptyState icon={CircleAlert} title={t("review.errorTitle")} description={error} />
      ) : !items ? (
        <div className="space-y-3" aria-busy="true">
          <Skeleton className="h-32 rounded-xl" />
          <Skeleton className="h-10" />
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          icon={CircleCheck}
          title={t("review.emptyTitle")}
          description={t("vocab.nothingDue")}
          action={
            <Button variant="outline" size="sm" onClick={() => start(true)}>
              {t("vocab.practiceAll")}
            </Button>
          }
        />
      ) : !item ? (
        <div
          className="flex flex-col items-center gap-4 py-10 text-center"
          data-testid="trainer-done"
        >
          <CircleCheck className="size-8 text-emerald-600" strokeWidth={1.75} aria-hidden />
          <div className="space-y-1">
            <h2 className="text-lg">{t("review.doneTitle")}</h2>
            <p className="text-[13px] text-muted-foreground">
              {t("vocab.score", { n: correct, total })}
            </p>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => start(true)}>
              {t("vocab.practiceAll")}
            </Button>
            <Button onClick={onClose}>{t("review.back")}</Button>
          </div>
        </div>
      ) : (
        <div className="space-y-5">
          <div className="rounded-xl border bg-card p-6 text-center">
            <p className="mb-2 text-xs text-muted-foreground">
              {item.direction === "fwd"
                ? `${object.langFrom.toUpperCase()} → ${object.langTo.toUpperCase()}`
                : `${object.langTo.toUpperCase()} → ${object.langFrom.toUpperCase()}`}
            </p>
            <p className="text-2xl font-semibold tracking-tight" data-testid="trainer-prompt">
              {item.prompt}
            </p>
          </div>

          {mode === "type" ? (
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (feedback) advance();
                else submit();
              }}
            >
              <Input
                ref={input}
                value={answer}
                onChange={(e) => setAnswer(e.target.value)}
                readOnly={Boolean(feedback)}
                placeholder={t("vocab.typeAnswer")}
                aria-label={t("vocab.typeAnswer")}
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                lang={item.answerLang}
                className={cn(
                  "h-11 text-base",
                  feedback &&
                    (feedback.correct
                      ? "border-emerald-600"
                      : "border-red-600 dark:border-red-400"),
                )}
              />
              {!feedback && (
                <Button type="submit" className="h-11" disabled={!answer.trim()}>
                  {t("vocab.check")}
                </Button>
              )}
            </form>
          ) : (
            <div className="grid gap-2 sm:grid-cols-2" role="group" aria-label={t("vocab.options")}>
              {item.options.map((o) => {
                const isAnswer = o === item.expected;
                const picked = feedback?.picked === o;
                return (
                  <Button
                    key={o}
                    variant="outline"
                    className={cn(
                      "h-auto min-h-12 justify-start px-4 py-3 text-left text-[15px] whitespace-normal",
                      feedback &&
                        isAnswer &&
                        "border-emerald-600 text-emerald-700 dark:text-emerald-400",
                      feedback &&
                        picked &&
                        !isAnswer &&
                        "border-red-600 text-red-600 dark:border-red-400 dark:text-red-400",
                    )}
                    disabled={Boolean(feedback) && !picked && !isAnswer}
                    onClick={() => submit(o)}
                  >
                    {o}
                  </Button>
                );
              })}
            </div>
          )}

          {feedback && (
            <div className="space-y-4" aria-live="polite">
              <div className="flex items-start gap-2 text-sm" data-testid="trainer-feedback">
                {feedback.correct ? (
                  <Check className="mt-0.5 size-4 shrink-0 text-emerald-600" aria-hidden />
                ) : (
                  <X
                    className="mt-0.5 size-4 shrink-0 text-red-600 dark:text-red-400"
                    aria-hidden
                  />
                )}
                <p>
                  {feedback.correct
                    ? feedback.match && feedback.match.kind !== "exact"
                      ? t("vocab.spelling", { answer: feedback.match.expected })
                      : t("vocab.correct")
                    : t("vocab.wrong", { answer: item.expected })}
                </p>
              </div>
              {!feedback.correct && other && (
                <p
                  className="text-sm text-amber-700 dark:text-amber-400"
                  data-testid="answered-other"
                >
                  {t("confusion.answeredOther", { other })}
                </p>
              )}
              <ConfusedWith wsId={wsId} item={{ objectId: object.id, itemId: item.itemId }} />
              <Button ref={next} className="w-full sm:w-auto" onClick={advance}>
                {t("vocab.next")}
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
