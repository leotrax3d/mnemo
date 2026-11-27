import type { Quiz, QuizQuestion } from "@mnemo/core";
import { Check, ListChecks, RotateCcw, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { EmptyState } from "@/components/empty-state";
import { Markdown } from "@/components/markdown/markdown";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { t } from "@/i18n";
import { answerText, isAnswered, isCorrect, scoreQuiz, type QuizResponse } from "@/lib/quiz";
import { cn } from "@/lib/utils";
import { ObjectHeader, RendererPage, type HeaderInfo } from "../object-header";

type Phase =
  | { kind: "intro" }
  | { kind: "run"; ids: string[]; at: number; checked: boolean }
  | { kind: "results"; ids: string[] };

/** Quiz runner (one question per screen) with a results page and explanations. */
export function QuizView({ object, header }: { object: Quiz; header: HeaderInfo }) {
  const [state, setPhase] = useState<Phase>({ kind: "intro" });
  const [responses, setResponses] = useState<Record<string, QuizResponse>>({});
  const byId = new Map(object.questions.map((q) => [q.id, q]));
  // Questions removed mid-run (e.g. by the agent) drop out; past the end shows the results.
  let phase = state;
  if (phase.kind === "run") {
    const ids = phase.ids.filter((id) => byId.has(id));
    phase = phase.at >= ids.length ? { kind: "results", ids } : { ...phase, ids };
  }

  const run = (ids: string[]) => {
    setResponses((r) => Object.fromEntries(Object.entries(r).filter(([id]) => !ids.includes(id))));
    setPhase({ kind: "run", ids, at: 0, checked: false });
  };

  if (object.questions.length === 0) {
    return (
      <RendererPage>
        <ObjectHeader info={header} className="mb-8" />
        <EmptyState
          icon={ListChecks}
          title={t("quiz.emptyTitle")}
          description={t("quiz.emptyBody")}
        />
      </RendererPage>
    );
  }

  if (phase.kind === "intro") {
    return (
      <RendererPage>
        <ObjectHeader info={header} className="mb-8" />
        <div className="mx-auto flex max-w-xl flex-col items-start gap-4 rounded-xl border bg-card p-6">
          <p className="text-muted-foreground">{t("quiz.intro", { n: object.questions.length })}</p>
          <Button onClick={() => run(object.questions.map((q) => q.id))}>{t("quiz.start")}</Button>
        </div>
      </RendererPage>
    );
  }

  if (phase.kind === "results") {
    const questions = phase.ids.flatMap((id) => byId.get(id) ?? []);
    const score = scoreQuiz(questions, responses);
    return (
      <RendererPage>
        <ObjectHeader info={header} className="mb-8" />
        <div className="mx-auto max-w-2xl space-y-6" data-testid="quiz-results">
          <div className="flex flex-wrap items-center gap-4 rounded-xl border bg-card p-6">
            <div className="flex-1">
              <p className="text-3xl font-semibold tracking-tight tabular-nums">
                {score.correct} / {score.total}
              </p>
              <p className="text-[13px] text-muted-foreground">
                {t("quiz.scoreLine", { percent: score.percent })}
              </p>
            </div>
            {score.wrong.length > 0 && (
              <Button variant="outline" onClick={() => run(score.wrong)}>
                <RotateCcw />
                {t("quiz.retryWrong", { n: score.wrong.length })}
              </Button>
            )}
            <Button onClick={() => run(object.questions.map((q) => q.id))}>
              {t("quiz.again")}
            </Button>
          </div>
          <ol className="space-y-3">
            {questions.map((q, i) => (
              <ResultRow key={q.id} q={q} n={i + 1} response={responses[q.id]} />
            ))}
          </ol>
        </div>
      </RendererPage>
    );
  }

  const q = byId.get(phase.ids[phase.at] ?? "");
  if (!q) return null;
  const response = responses[q.id];
  const last = phase.at === phase.ids.length - 1;
  const next = () =>
    last
      ? setPhase({ kind: "results", ids: phase.ids })
      : setPhase({ ...phase, at: phase.at + 1, checked: false });

  return (
    <RendererPage>
      <div className="mx-auto max-w-xl space-y-6" data-testid="quiz-runner">
        <div className="space-y-2">
          <div className="flex justify-between text-[13px] text-muted-foreground">
            <span className="truncate">{object.title}</span>
            <span className="tabular-nums">
              {t("quiz.position", { n: phase.at + 1, total: phase.ids.length })}
            </span>
          </div>
          <Progress
            value={(phase.at / phase.ids.length) * 100}
            className="h-1"
            aria-label={t("review.progress")}
          />
        </div>
        <QuestionStep
          key={q.id}
          q={q}
          response={response}
          checked={phase.checked}
          onChange={(r) => setResponses({ ...responses, [q.id]: r })}
          onCheck={() => setPhase({ ...phase, checked: true })}
          onNext={next}
          last={last}
        />
      </div>
    </RendererPage>
  );
}

function QuestionStep({
  q,
  response,
  checked,
  onChange,
  onCheck,
  onNext,
  last,
}: {
  q: QuizQuestion;
  response: QuizResponse | undefined;
  checked: boolean;
  onChange: (r: QuizResponse) => void;
  onCheck: () => void;
  onNext: () => void;
  last: boolean;
}) {
  const nextRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (checked) nextRef.current?.focus();
  }, [checked]);
  const right = checked && isCorrect(q, response);
  const optionState = (i: number) => {
    if (!checked) return undefined;
    const isAnswer = Array.isArray(q.answer) ? q.answer.includes(i) : q.answer === i;
    const picked = Array.isArray(response) ? response.includes(i) : response === i;
    if (isAnswer) return "right";
    if (picked) return "wrong";
    return undefined;
  };
  const optionClass = (state: string | undefined) =>
    cn(
      "flex min-h-12 cursor-pointer items-center gap-3 rounded-lg border px-4 py-3 transition-colors hover:bg-accent/50 has-[:focus-visible]:ring-[3px] has-[:focus-visible]:ring-ring/50",
      state === "right" && "border-emerald-600",
      state === "wrong" && "border-red-600 dark:border-red-400",
      checked && "pointer-events-none",
    );

  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (checked) onNext();
        else if (isAnswered(q, response)) onCheck();
      }}
    >
      <fieldset className="space-y-4" disabled={checked}>
        <legend className="mb-4">
          <Markdown size="card" className="text-lg font-semibold tracking-tight">
            {q.prompt}
          </Markdown>
          {q.kind === "multi" && (
            <p className="mt-1 text-[13px] text-muted-foreground">{t("quiz.pickAll")}</p>
          )}
        </legend>
        {q.kind === "single" && (
          <RadioGroup
            value={typeof response === "number" ? String(response) : ""}
            onValueChange={(v) => onChange(Number(v))}
            className="gap-2"
          >
            {q.options?.map((o, i) => (
              <Label key={i} className={optionClass(optionState(i))}>
                <RadioGroupItem value={String(i)} />
                <span className="font-normal">{o}</span>
              </Label>
            ))}
          </RadioGroup>
        )}
        {q.kind === "multi" && (
          <div className="grid gap-2">
            {q.options?.map((o, i) => {
              const list = Array.isArray(response) ? response : [];
              return (
                <Label key={i} className={optionClass(optionState(i))}>
                  <Checkbox
                    checked={list.includes(i)}
                    onCheckedChange={(c) =>
                      onChange(c ? [...list, i].sort((a, b) => a - b) : list.filter((x) => x !== i))
                    }
                  />
                  <span className="font-normal">{o}</span>
                </Label>
              );
            })}
          </div>
        )}
        {q.kind === "truefalse" && (
          <RadioGroup
            value={typeof response === "boolean" ? String(response) : ""}
            onValueChange={(v) => onChange(v === "true")}
            className="grid grid-cols-2 gap-2"
          >
            {[true, false].map((v) => {
              const state = checked
                ? q.answer === v
                  ? "right"
                  : response === v
                    ? "wrong"
                    : undefined
                : undefined;
              return (
                <Label key={String(v)} className={optionClass(state)}>
                  <RadioGroupItem value={String(v)} />
                  <span className="font-normal">{v ? t("quiz.true") : t("quiz.false")}</span>
                </Label>
              );
            })}
          </RadioGroup>
        )}
        {q.kind === "short" && (
          <Input
            autoFocus
            value={typeof response === "string" ? response : ""}
            onChange={(e) => onChange(e.target.value)}
            placeholder={t("quiz.typeAnswer")}
            aria-label={t("quiz.typeAnswer")}
            className={cn(
              "h-11 text-base",
              checked && (right ? "border-emerald-600" : "border-red-600"),
            )}
          />
        )}
      </fieldset>
      {checked && (
        <div
          className="space-y-2 rounded-lg border bg-muted/40 px-4 py-3"
          aria-live="polite"
          data-testid="quiz-feedback"
        >
          <p className="flex items-center gap-2 text-sm font-medium">
            {right ? (
              <Check className="size-4 text-emerald-600" aria-hidden />
            ) : (
              <X className="size-4 text-red-600 dark:text-red-400" aria-hidden />
            )}
            {right
              ? t("quiz.right")
              : t("quiz.wrongAnswer", { answer: answerText(q, t("quiz.true"), t("quiz.false")) })}
          </p>
          <Markdown size="sm" className="text-muted-foreground">
            {q.explanation}
          </Markdown>
        </div>
      )}
      <div className="flex justify-end">
        {checked ? (
          <Button ref={nextRef} type="submit">
            {last ? t("quiz.seeResults") : t("quiz.next")}
          </Button>
        ) : (
          <Button type="submit" disabled={!isAnswered(q, response)}>
            {t("quiz.check")}
          </Button>
        )}
      </div>
    </form>
  );
}

function ResultRow({
  q,
  n,
  response,
}: {
  q: QuizQuestion;
  n: number;
  response: QuizResponse | undefined;
}) {
  const right = isCorrect(q, response);
  const yours =
    response === undefined
      ? t("quiz.noAnswer")
      : answerText({ ...q, answer: response } as QuizQuestion, t("quiz.true"), t("quiz.false"));
  return (
    <li className="space-y-2 rounded-xl border bg-card p-4">
      <div className="flex items-start gap-3">
        <span
          className={cn(
            "mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border",
            right
              ? "border-emerald-600 text-emerald-600"
              : "border-red-600 text-red-600 dark:border-red-400 dark:text-red-400",
          )}
          aria-label={right ? t("quiz.right") : t("quiz.wrong")}
        >
          {right ? <Check className="size-3" /> : <X className="size-3" />}
        </span>
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex gap-1.5 font-medium">
            <span className="tabular-nums">{n}.</span>
            <Markdown size="sm" className="min-w-0 flex-1">
              {q.prompt}
            </Markdown>
          </div>
          {!right && (
            <p className="text-[13px] text-muted-foreground">
              {t("quiz.yours", { answer: yours })} ·{" "}
              {t("quiz.correctIs", { answer: answerText(q, t("quiz.true"), t("quiz.false")) })}
            </p>
          )}
          <Markdown size="sm" className="text-muted-foreground">
            {q.explanation}
          </Markdown>
        </div>
      </div>
    </li>
  );
}
