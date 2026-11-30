import {
  checkMathAnswer,
  formatNumber,
  generateInstance,
  reviewUnits,
  templateProblems,
  type MathGenerator,
  type MathTemplate,
} from "@mnemo/core";
import { Calculator, CircleCheck, CircleX, Pencil, Plus, RefreshCw, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/empty-state";
import { Markdown } from "@/components/markdown/markdown";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { t } from "@/i18n";
import { countDue } from "@/lib/due";
import { markPlaceholders } from "@/lib/math-text";
import { useRendererEnv } from "../env";
import { ObjectHeader, RendererPage, type HeaderInfo } from "../object-header";
import { ReviewSession } from "../review/review-session";

const NEW_PER_SESSION = 20;

/** Math generator: templates with variable ranges; answers are computed, never typed in. */
export function MathView({ object, header }: { object: MathGenerator; header: HeaderInfo }) {
  const env = useRendererEnv();
  const [studying, setStudying] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const counts = countDue(env.review.states, reviewUnits(object));
  const studyCount = counts.due + Math.min(counts.fresh, NEW_PER_SESSION);

  if (studying)
    return (
      <ReviewSession
        object={object}
        subjectHue={header.workspaceHue}
        onClose={() => setStudying(false)}
      />
    );

  const remove = (tpl: MathTemplate) => {
    const at = object.templates.findIndex((x) => x.id === tpl.id);
    void env.patch.remove([tpl.id]).then(() =>
      toast(t("math.deleted"), {
        action: { label: t("common.undo"), onClick: () => void env.patch.add([tpl], at) },
      }),
    );
  };

  return (
    <RendererPage>
      <ObjectHeader
        info={header}
        extraMeta={
          env.review.states && object.templates.length
            ? [t("deck.dueMeta", { n: studyCount })]
            : undefined
        }
        actions={
          <>
            <Button
              variant="outline"
              onClick={() => setEditing("new")}
              disabled={editing === "new"}
            >
              <Plus />
              {t("math.add")}
            </Button>
            {object.templates.length > 0 && (
              <Button onClick={() => setStudying(true)} disabled={studyCount === 0}>
                {studyCount ? t("deck.study", { n: studyCount }) : t("deck.caughtUp")}
              </Button>
            )}
          </>
        }
        className="mb-8"
      />
      {editing === "new" && (
        <div className="mb-4">
          <TemplateEditor
            onCancel={() => setEditing(null)}
            onSave={async (draft) => {
              await env.patch.add([draft], 0);
              setEditing(null);
            }}
          />
        </div>
      )}
      {object.templates.length === 0 && editing !== "new" ? (
        <EmptyState
          icon={Calculator}
          title={t("math.emptyTitle")}
          description={t("math.emptyBody")}
          action={
            <Button variant="outline" size="sm" onClick={() => setEditing("new")}>
              <Plus />
              {t("math.add")}
            </Button>
          }
        />
      ) : (
        <ul className="grid gap-4 lg:grid-cols-2" aria-label={t("math.templates")}>
          {object.templates.map((tpl) =>
            editing === tpl.id ? (
              <li key={tpl.id} className="lg:col-span-2">
                <TemplateEditor
                  template={tpl}
                  onCancel={() => setEditing(null)}
                  onDelete={() => {
                    setEditing(null);
                    remove(tpl);
                  }}
                  onSave={async (draft) => {
                    await env.patch.update([{ id: tpl.id, ...draft }]);
                    setEditing(null);
                  }}
                />
              </li>
            ) : (
              <TemplateCard key={tpl.id} template={tpl} onEdit={() => setEditing(tpl.id)} />
            ),
          )}
        </ul>
      )}
    </RendererPage>
  );
}

function TemplateCard({ template, onEdit }: { template: MathTemplate; onEdit: () => void }) {
  const [seed, setSeed] = useState(1);
  const [value, setValue] = useState("");
  const [result, setResult] = useState<boolean | null>(null);
  const inst = useMemo(() => {
    try {
      return generateInstance(template, seed);
    } catch {
      return null;
    }
  }, [template, seed]);
  const next = () => {
    setSeed((s) => s + 1);
    setValue("");
    setResult(null);
  };
  return (
    <li
      className="group flex flex-col gap-4 rounded-xl border bg-card p-5"
      data-testid="math-template"
    >
      <div className="flex items-start gap-2">
        <Markdown size="card" className="flex-1 text-[15px] font-medium">
          {markPlaceholders(template.text)}
        </Markdown>
        <Button
          variant="ghost"
          size="icon-sm"
          className="-my-1 -mr-2 text-muted-foreground"
          aria-label={t("math.edit")}
          onClick={onEdit}
        >
          <Pencil />
        </Button>
      </div>
      <dl className="flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-muted-foreground">
        {Object.entries(template.vars).map(([name, [min, max, step]]) => (
          <div key={name} className="flex gap-1">
            <dt className="font-medium text-foreground">{name}</dt>
            <dd className="tabular-nums">
              {min}–{max}
              {step !== 1 && ` (${t("math.step")} ${step})`}
            </dd>
          </div>
        ))}
        <div className="flex gap-1">
          <dt>=</dt>
          <dd className="font-mono text-foreground">{template.answer}</dd>
          {template.unit && <dd>{template.unit}</dd>}
        </div>
      </dl>
      {inst && (
        <div className="space-y-3 rounded-lg bg-muted/40 p-4">
          <Markdown className="text-[14px]">{inst.question}</Markdown>
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (value.trim()) setResult(checkMathAnswer(template, inst.answer, value).correct);
            }}
          >
            <Input
              value={value}
              onChange={(e) => {
                setValue(e.target.value);
                setResult(null);
              }}
              inputMode="decimal"
              aria-label={t("math.yourAnswer")}
              placeholder={t("math.placeholder")}
              className="h-9 bg-background"
            />
            <Button type="submit" variant="outline" size="sm" className="h-9">
              {t("math.check")}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-9"
              aria-label={t("math.newNumbers")}
              onClick={next}
            >
              <RefreshCw />
            </Button>
          </form>
          {result !== null && (
            <p
              className={
                result
                  ? "flex items-center gap-1.5 text-[13px] text-emerald-700 dark:text-emerald-400"
                  : "flex items-center gap-1.5 text-[13px] text-red-600 dark:text-red-400"
              }
            >
              {result ? <CircleCheck className="size-4" /> : <CircleX className="size-4" />}
              {result
                ? t("math.correct")
                : `${t("math.answerIs")} ${formatNumber(inst.answer, template.decimals)}${template.unit ? ` ${template.unit}` : ""}`}
            </p>
          )}
        </div>
      )}
    </li>
  );
}

type Draft = Pick<MathTemplate, "text" | "vars" | "answer"> &
  Partial<Pick<MathTemplate, "unit" | "decimals" | "explanation">>;

interface VarRow {
  name: string;
  min: string;
  max: string;
  step: string;
}

function rowsOf(vars: MathTemplate["vars"] | undefined): VarRow[] {
  const rows = Object.entries(vars ?? {}).map(([name, [min, max, step]]) => ({
    name,
    min: String(min),
    max: String(max),
    step: String(step),
  }));
  return rows.length ? rows : [{ name: "a", min: "1", max: "10", step: "1" }];
}

function TemplateEditor({
  template,
  onSave,
  onCancel,
  onDelete,
}: {
  template?: MathTemplate;
  onSave: (draft: Draft) => Promise<void>;
  onCancel: () => void;
  onDelete?: () => void;
}) {
  const [text, setText] = useState(template?.text ?? "");
  const [answer, setAnswer] = useState(template?.answer ?? "");
  const [unit, setUnit] = useState(template?.unit ?? "");
  const [decimals, setDecimals] = useState(
    template?.decimals === undefined ? "" : String(template.decimals),
  );
  const [explanation, setExplanation] = useState(template?.explanation ?? "");
  const [rows, setRows] = useState<VarRow[]>(() => rowsOf(template?.vars));
  const [saving, setSaving] = useState(false);

  const vars = Object.fromEntries(
    rows
      .filter((r) => r.name.trim())
      .map((r) => [r.name.trim(), [Number(r.min), Number(r.max), Number(r.step)] as const]),
  ) as MathTemplate["vars"];
  const dec = decimals.trim() === "" ? undefined : Number(decimals);
  const draft: Draft = {
    text: text.trim(),
    vars,
    answer: answer.trim(),
    ...(unit.trim() ? { unit: unit.trim() } : {}),
    ...(dec !== undefined && Number.isInteger(dec) && dec >= 0 && dec <= 6
      ? { decimals: dec }
      : {}),
    ...(explanation.trim() ? { explanation: explanation.trim() } : {}),
  };
  const problems =
    draft.text && draft.answer
      ? templateProblems(draft)
      : [{ path: "text", message: t("math.needTextAnswer") }];
  const preview = problems.length === 0 ? generateInstance(draft, 7) : null;

  const setRow = (i: number, patch: Partial<VarRow>) =>
    setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  return (
    <form
      className="space-y-4 rounded-xl border bg-card p-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (problems.length) return;
        setSaving(true);
        void onSave(draft).finally(() => setSaving(false));
      }}
      aria-label={template ? t("math.edit") : t("math.add")}
    >
      <div className="space-y-1.5">
        <Label htmlFor="math-text">{t("math.text")}</Label>
        <Textarea
          id="math-text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={t("math.textPlaceholder")}
          rows={2}
          autoFocus
        />
      </div>
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">{t("math.vars")}</legend>
        {rows.map((r, i) => (
          <div key={i} className="grid grid-cols-[1fr_1fr_1fr_1fr_auto] gap-2">
            {(["name", "min", "max", "step"] as const).map((k) => (
              <Input
                key={k}
                value={r[k]}
                onChange={(e) => setRow(i, { [k]: e.target.value })}
                aria-label={`${t(`math.${k}`)} ${i + 1}`}
                placeholder={t(`math.${k}`)}
                inputMode={k === "name" ? "text" : "decimal"}
                className="h-9"
              />
            ))}
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-9"
              aria-label={t("math.removeVar")}
              disabled={rows.length === 1}
              onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}
            >
              <Trash2 />
            </Button>
          </div>
        ))}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={rows.length >= 8}
          onClick={() => setRows((rs) => [...rs, { name: "", min: "1", max: "10", step: "1" }])}
        >
          <Plus />
          {t("math.addVar")}
        </Button>
      </fieldset>
      <div className="grid gap-3 sm:grid-cols-[2fr_1fr_1fr]">
        <div className="space-y-1.5">
          <Label htmlFor="math-answer">{t("math.formula")}</Label>
          <Input
            id="math-answer"
            value={answer}
            onChange={(e) => setAnswer(e.target.value)}
            placeholder="d/t"
            className="font-mono"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="math-unit">{t("math.unit")}</Label>
          <Input
            id="math-unit"
            value={unit}
            onChange={(e) => setUnit(e.target.value)}
            placeholder="km/h"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="math-dec">{t("math.decimals")}</Label>
          <Input
            id="math-dec"
            value={decimals}
            onChange={(e) => setDecimals(e.target.value)}
            inputMode="numeric"
            placeholder="2"
          />
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="math-expl">{t("math.explanation")}</Label>
        <Textarea
          id="math-expl"
          value={explanation}
          onChange={(e) => setExplanation(e.target.value)}
          rows={2}
        />
      </div>
      <div className="min-h-5 text-[13px]" aria-live="polite">
        {problems.length > 0 ? (
          <p className="text-red-600 dark:text-red-400" data-testid="math-problem">
            {problems[0]?.path}: {problems[0]?.message}
          </p>
        ) : (
          preview && (
            <p className="text-muted-foreground">
              {t("math.preview")} {preview.question} →{" "}
              {formatNumber(preview.answer, draft.decimals)}
              {draft.unit ? ` ${draft.unit}` : ""}
            </p>
          )
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {onDelete && (
          <Button type="button" variant="ghost" className="text-red-600" onClick={onDelete}>
            <Trash2 />
            {t("common.delete")}
          </Button>
        )}
        <div className="ml-auto flex gap-2">
          <Button type="button" variant="outline" onClick={onCancel}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" disabled={problems.length > 0 || saving}>
            {t("common.save")}
          </Button>
        </div>
      </div>
    </form>
  );
}
