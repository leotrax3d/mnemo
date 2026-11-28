import type { ExamDto, ExamQuestion, ExamResultDto, GradeScale, SubmitExamBody } from "@mnemo/core";
import { useMutation } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Check, Timer, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Markdown } from "@/components/markdown/markdown";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import { useAgentSend } from "@/hooks/use-agent-send";
import { t } from "@/i18n";
import { api, qk, queryClient } from "@/lib/api";
import {
  formatClock,
  gradeExamQuestion,
  initialOrder,
  moveItem,
  needsSelfCheck,
  type ExamResponse,
} from "@/lib/exam";
import { reportConfusion } from "@/lib/confusions";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/stores/ui";

type Phase = "answer" | "check" | "result";

/** Full-screen timed exam: answer (no hints) → self-check free-text cards → result. */
export function ExamRunner() {
  const run = useUiStore((s) => s.examRun);
  const setRun = useUiStore((s) => s.setExamRun);
  if (!run) return null;
  return (
    <Runner key={run.exam.id} exam={run.exam} scale={run.scale} onClose={() => setRun(null)} />
  );
}

function Runner({
  exam,
  scale,
  onClose,
}: {
  exam: ExamDto;
  scale: GradeScale;
  onClose: () => void;
}) {
  const [phase, setPhase] = useState<Phase>("answer");
  const [i, setI] = useState(0);
  const [responses, setResponses] = useState<Record<string, ExamResponse>>({});
  const [self, setSelf] = useState<Record<string, boolean>>({});
  const [result, setResult] = useState<ExamResultDto | null>(null);
  const [startedAt] = useState(() => Date.now());
  const [usedSec, setUsedSec] = useState(0);
  const limit = exam.durationMin * 60;
  const total = exam.questions.length;
  const q = exam.questions[i];

  useEffect(() => {
    if (phase !== "answer") return;
    const tick = setInterval(() => {
      const s = Math.floor((Date.now() - startedAt) / 1000);
      setUsedSec(s);
      if (s >= limit) {
        toast.message(t("exam.timeUp"));
        setPhase("check");
      }
    }, 500);
    return () => clearInterval(tick);
  }, [phase, limit, startedAt]);

  const toCheck = useMemo(() => exam.questions.filter(needsSelfCheck), [exam]);
  const submit = useMutation({
    mutationFn: () => {
      const answers = exam.questions.map((x) => {
        const g = gradeExamQuestion(x, responses[x.id]);
        const correct = g.selfCheck ? self[x.id] === true : g.correct;
        return { questionId: x.id, correct, score: g.selfCheck ? (correct ? 1 : 0) : g.score };
      });
      // Wrong typed answers that belong to another item feed confusion detection.
      for (const [n, x] of exam.questions.entries()) {
        const r = responses[x.id];
        if (answers[n]?.correct || r?.kind !== "text" || !r.value.trim()) continue;
        if (x.part === "cards" || x.part === "math" || x.part === "vocab")
          void reportConfusion(exam.workspaceId, {
            objectId: x.objectId,
            itemId: x.itemId,
            direction: "fwd",
            given: r.value,
          });
      }
      const body: SubmitExamBody = {
        examId: exam.id,
        durationMin: exam.durationMin,
        usedSec: Math.min(limit, usedSec),
        scale,
        answers,
        questions: exam.questions.map((x) => ({
          id: x.id,
          part: x.part,
          topic: x.topic,
          objectId: x.objectId,
          itemId: x.itemId,
        })),
      };
      return api<ExamResultDto>("POST", `/workspaces/${exam.workspaceId}/exams/results`, body);
    },
    onSuccess: (r) => {
      setResult(r);
      setPhase("result");
      void queryClient.invalidateQueries({ queryKey: qk.overview });
    },
    onError: (e) => toast.error(e.message),
  });

  const finish = () => {
    setUsedSec(Math.floor((Date.now() - startedAt) / 1000));
    if (toCheck.length) setPhase("check");
    else submit.mutate();
  };
  const quit = () => {
    if (phase === "result" || window.confirm(t("exam.confirmQuit"))) onClose();
  };
  const left = limit - usedSec;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t("exam.setupTitle")}
      className="fixed inset-0 z-50 flex flex-col bg-background"
      data-testid="exam-runner"
    >
      <header className="flex h-14 shrink-0 items-center gap-3 border-b px-3 sm:px-6">
        <Button variant="ghost" size="icon-sm" aria-label={t("exam.quit")} onClick={quit}>
          <X />
        </Button>
        <h1 className="truncate text-sm font-semibold">
          {phase === "answer"
            ? t("exam.question", { n: i + 1, total })
            : phase === "check"
              ? t("exam.checkTitle")
              : t("exam.resultTitle")}
        </h1>
        {phase === "answer" && (
          <span
            className={cn(
              "ml-auto flex items-center gap-1.5 text-sm tabular-nums",
              left < 60 && "text-red-600 dark:text-red-400",
            )}
            aria-label={t("exam.timeLeft")}
            role="timer"
          >
            <Timer className="size-4" aria-hidden />
            {formatClock(left)}
          </span>
        )}
      </header>
      {phase === "answer" && (
        <Progress value={((i + 1) / total) * 100} className="h-1 rounded-none" />
      )}
      <main className="min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-8">
        <div className="mx-auto max-w-xl">
          {phase === "answer" && q && (
            <QuestionView
              q={q}
              r={responses[q.id]}
              onChange={(r) => setResponses((m) => ({ ...m, [q.id]: r }))}
            />
          )}
          {phase === "check" && (
            <SelfCheck
              questions={toCheck}
              responses={responses}
              self={self}
              onMark={(id, ok) => setSelf((m) => ({ ...m, [id]: ok }))}
            />
          )}
          {phase === "result" && result && <ResultView r={result} onDone={onClose} />}
        </div>
      </main>
      {phase !== "result" && (
        <footer className="flex items-center justify-between gap-2 border-t px-4 py-3 sm:px-8">
          {phase === "answer" ? (
            <>
              <Button variant="outline" disabled={i === 0} onClick={() => setI(i - 1)}>
                {t("exam.prev")}
              </Button>
              {i + 1 < total ? (
                <Button onClick={() => setI(i + 1)}>{t("exam.next")}</Button>
              ) : (
                <Button onClick={finish}>{t("exam.finish")}</Button>
              )}
            </>
          ) : (
            <Button
              className="ml-auto"
              disabled={toCheck.some((x) => self[x.id] === undefined) || submit.isPending}
              onClick={() => submit.mutate()}
            >
              {t("exam.showResult")}
            </Button>
          )}
        </footer>
      )}
    </div>
  );
}

function QuestionView({
  q,
  r,
  onChange,
}: {
  q: ExamQuestion;
  r: ExamResponse | undefined;
  onChange: (r: ExamResponse) => void;
}) {
  const text = r?.kind === "text" ? r.value : "";
  return (
    <div className="space-y-5">
      <p className="text-xs text-muted-foreground">
        {t(`exam.part.${q.part}`)} · {q.topic}
      </p>
      <div className="text-lg">
        <Markdown>{q.prompt}</Markdown>
      </div>
      {(q.part === "cards" || q.part === "math") && (
        <Textarea
          aria-label={t("exam.yourAnswer")}
          placeholder={t("exam.typeAnswer")}
          rows={4}
          value={text}
          onChange={(e) => onChange({ kind: "text", value: e.target.value })}
        />
      )}
      {q.part === "vocab" && (
        <Input
          aria-label={t("exam.yourAnswer")}
          placeholder={t("exam.typeAnswer")}
          autoComplete="off"
          lang={q.lang}
          value={text}
          onChange={(e) => onChange({ kind: "text", value: e.target.value })}
        />
      )}
      {q.part === "quiz" && q.kind === "short" && (
        <Input
          aria-label={t("exam.yourAnswer")}
          placeholder={t("exam.typeAnswer")}
          value={text}
          onChange={(e) => onChange({ kind: "text", value: e.target.value })}
        />
      )}
      {q.part === "quiz" && q.kind === "single" && (
        <RadioGroup
          value={r?.kind === "choice" ? String(r.value) : ""}
          onValueChange={(v) => onChange({ kind: "choice", value: Number(v) })}
          className="gap-2"
        >
          {q.options?.map((o, n) => (
            <Label
              key={n}
              htmlFor={`opt-${n}`}
              className="flex cursor-pointer items-center gap-3 rounded-xl border p-3 font-normal"
            >
              <RadioGroupItem id={`opt-${n}`} value={String(n)} />
              <Markdown>{o}</Markdown>
            </Label>
          ))}
        </RadioGroup>
      )}
      {q.part === "quiz" && q.kind === "multi" && (
        <div className="grid gap-2">
          {q.options?.map((o, n) => {
            const chosen = r?.kind === "choices" ? r.value : [];
            return (
              <Label
                key={n}
                htmlFor={`opt-${n}`}
                className="flex cursor-pointer items-center gap-3 rounded-xl border p-3 font-normal"
              >
                <Checkbox
                  id={`opt-${n}`}
                  checked={chosen.includes(n)}
                  onCheckedChange={(v) =>
                    onChange({
                      kind: "choices",
                      value: v === true ? [...chosen, n] : chosen.filter((x) => x !== n),
                    })
                  }
                />
                <Markdown>{o}</Markdown>
              </Label>
            );
          })}
        </div>
      )}
      {q.part === "quiz" && q.kind === "truefalse" && (
        <div className="grid grid-cols-2 gap-2">
          {[true, false].map((v) => (
            <Button
              key={String(v)}
              variant={r?.kind === "bool" && r.value === v ? "default" : "outline"}
              aria-pressed={r?.kind === "bool" && r.value === v}
              onClick={() => onChange({ kind: "bool", value: v })}
            >
              {v ? t("exam.true") : t("exam.false")}
            </Button>
          ))}
        </div>
      )}
      {q.part === "timeline" && <OrderList q={q} r={r} onChange={onChange} />}
    </div>
  );
}

function OrderList({
  q,
  r,
  onChange,
}: {
  q: Extract<ExamQuestion, { part: "timeline" }>;
  r: ExamResponse | undefined;
  onChange: (r: ExamResponse) => void;
}) {
  const order = r?.kind === "order" ? r.value : initialOrder(q);
  return (
    <div className="space-y-2">
      <p className="text-[13px] text-muted-foreground">{t("exam.orderHint")}</p>
      <ol className="space-y-2">
        {order.map((idx, pos) => (
          <li key={idx} className="flex items-center gap-2 rounded-xl border p-2 pl-3">
            <span className="w-5 text-xs text-muted-foreground tabular-nums">{pos + 1}</span>
            <span className="flex-1 text-sm">{q.items[idx]}</span>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={`${t("exam.moveUp")}: ${q.items[idx] ?? ""}`}
              disabled={pos === 0}
              onClick={() => onChange({ kind: "order", value: moveItem(order, pos, -1) })}
            >
              <ArrowUp />
            </Button>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={`${t("exam.moveDown")}: ${q.items[idx] ?? ""}`}
              disabled={pos === order.length - 1}
              onClick={() => onChange({ kind: "order", value: moveItem(order, pos, 1) })}
            >
              <ArrowDown />
            </Button>
          </li>
        ))}
      </ol>
    </div>
  );
}

function SelfCheck({
  questions,
  responses,
  self,
  onMark,
}: {
  questions: ExamQuestion[];
  responses: Record<string, ExamResponse>;
  self: Record<string, boolean>;
  onMark: (id: string, ok: boolean) => void;
}) {
  const open = questions.filter((q) => self[q.id] === undefined).length;
  return (
    <div className="space-y-4">
      <p className="text-[13px] text-muted-foreground">{t("exam.checkIntro", { n: open })}</p>
      {questions.map((q) => {
        const r = responses[q.id];
        const given = r?.kind === "text" && r.value.trim() ? r.value : t("exam.noAnswer");
        const mark = self[q.id];
        return (
          <section key={q.id} className="space-y-2 rounded-xl border p-4" data-testid="self-check">
            <div className="text-sm font-medium">
              <Markdown>{q.prompt}</Markdown>
            </div>
            <div className="grid gap-2 text-sm sm:grid-cols-2">
              <div>
                <p className="text-xs text-muted-foreground">{t("exam.yourAnswer")}</p>
                <p className="whitespace-pre-wrap">{given}</p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground">{t("exam.expected")}</p>
                {"answer" in q && typeof q.answer === "string" && <Markdown>{q.answer}</Markdown>}
              </div>
            </div>
            <div className="flex gap-2">
              <Button
                size="sm"
                variant={mark === true ? "default" : "outline"}
                aria-pressed={mark === true}
                onClick={() => onMark(q.id, true)}
              >
                <Check className="size-3.5" />
                {t("exam.right")}
              </Button>
              <Button
                size="sm"
                variant={mark === false ? "default" : "outline"}
                aria-pressed={mark === false}
                onClick={() => onMark(q.id, false)}
              >
                <X className="size-3.5" />
                {t("exam.wrong")}
              </Button>
            </div>
          </section>
        );
      })}
    </div>
  );
}

function ResultView({ r, onDone }: { r: ExamResultDto; onDone: () => void }) {
  const { send } = useAgentSend(r.workspaceId);
  const setWorkspace = useUiStore((s) => s.setWorkspace);
  const setMobileTab = useUiStore((s) => s.setMobileTab);
  const practice = async () => {
    setWorkspace(r.workspaceId);
    setMobileTab("chat");
    const topics = r.weakTopics.map((w) => w.topic).join(", ");
    const ok = await send({
      text: t("exam.practiceText", { topics }),
      action: "practice-weak-spots",
    });
    if (ok) onDone();
  };
  const minutes = Math.round(r.usedSec / 60);
  return (
    <div className="space-y-5" data-testid="exam-result">
      <div className="rounded-xl border p-6 text-center">
        <p className="text-xs text-muted-foreground">{t("exam.grade")}</p>
        <p className="text-5xl font-semibold tracking-tight" data-testid="exam-grade">
          {r.grade}
        </p>
        <p className="mt-2 text-sm tabular-nums">
          {t("exam.points", {
            score: Math.round(r.score * 10) / 10,
            max: r.maxScore,
            pct: r.percent,
          })}
        </p>
        <p className="text-xs text-muted-foreground">
          {t("exam.used", { time: `${minutes} min` })}
        </p>
      </div>
      <section className="space-y-2">
        <h2 className="text-sm font-medium">{t("exam.weak")}</h2>
        {r.weakTopics.length === 0 ? (
          <p className="text-[13px] text-muted-foreground">{t("exam.noWeak")}</p>
        ) : (
          <ul className="divide-y rounded-xl border">
            {r.weakTopics.map((w) => (
              <li
                key={`${w.objectId}-${w.topic}`}
                className="flex items-center justify-between gap-2 p-3 text-sm"
              >
                <span className="truncate">{w.topic}</span>
                <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                  {t("exam.weakItem", { missed: w.missed, total: w.total })}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <div className="flex flex-wrap justify-end gap-2">
        {r.weakTopics.length > 0 && (
          <Button variant="outline" onClick={() => void practice()}>
            {t("exam.practice")}
          </Button>
        )}
        <Button onClick={onDone}>{t("exam.done")}</Button>
      </div>
    </div>
  );
}
