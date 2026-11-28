import type { FeynmanBody, FeynmanResult } from "@mnemo/core";
import { useMutation } from "@tanstack/react-query";
import { CircleCheck, CircleDashed, Mic, MicOff, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { useAgentSend } from "@/hooks/use-agent-send";
import { t } from "@/i18n";
import { api } from "@/lib/api";
import { useUiStore } from "@/stores/ui";

/* Minimal Web Speech API types (not in TypeScript's DOM lib). */
interface SpeechResultList {
  length: number;
  [i: number]: { isFinal: boolean; 0: { transcript: string } };
}
interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: { resultIndex: number; results: SpeechResultList }) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  start(): void;
  stop(): void;
}
type RecognitionCtor = new () => Recognition;

function recognitionCtor(): RecognitionCtor | null {
  const w = window as unknown as {
    SpeechRecognition?: RecognitionCtor;
    webkitSpeechRecognition?: RecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/** Dictation into a text value; `supported` is false where the browser has no recognizer. */
function useDictation(onText: (text: string) => void) {
  const [listening, setListening] = useState(false);
  const rec = useRef<Recognition | null>(null);
  const [supported] = useState(() => typeof window !== "undefined" && recognitionCtor() !== null);
  useEffect(() => () => rec.current?.stop(), []);
  const toggle = () => {
    if (listening) {
      rec.current?.stop();
      return;
    }
    const Ctor = recognitionCtor();
    if (!Ctor) return;
    const r = new Ctor();
    r.lang = navigator.language || "en-US";
    r.continuous = true;
    r.interimResults = false;
    r.onresult = (e) => {
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        if (res?.isFinal) onText(res[0].transcript.trim());
      }
    };
    r.onend = () => setListening(false);
    r.onerror = (e) => {
      if (e.error !== "aborted") toast.error(t("feynman.micError"));
      setListening(false);
    };
    rec.current = r;
    r.start();
    setListening(true);
  };
  return { supported, listening, toggle };
}

/** Feynman mode: explain a topic in your own words; the agent checks it against the sources. */
export function FeynmanDialog() {
  const state = useUiStore((s) => s.feynman);
  const setState = useUiStore((s) => s.setFeynman);
  return (
    <Dialog open={state !== null} onOpenChange={(o) => !o && setState(null)}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-lg">
        {state && <FeynmanBodyView key={`${state.wsId}:${state.topic}`} {...state} />}
      </DialogContent>
    </Dialog>
  );
}

function FeynmanBodyView({ wsId, topic: initialTopic }: { wsId: string; topic: string }) {
  const [topic, setTopic] = useState(initialTopic);
  const [text, setText] = useState("");
  const close = useUiStore((s) => s.setFeynman);
  const { send, ready } = useAgentSend(wsId);
  const dictation = useDictation((piece) => setText((x) => (x ? `${x} ${piece}` : piece)));
  const check = useMutation({
    mutationFn: (body: FeynmanBody) =>
      api<FeynmanResult>("POST", `/workspaces/${wsId}/feynman`, body),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (dictation.listening) dictation.toggle();
    check.mutate({ topic: topic.trim(), explanation: text.trim() });
  };
  const result = check.data;
  const makeCards = async () => {
    if (!result) return;
    const ok = await send({
      text: `${topic}: ${result.gaps.join("; ")}`,
      action: "make-flashcards",
    });
    if (ok) {
      toast.success(t("feynman.cardsAsked"));
      close(null);
    }
  };

  return (
    <form onSubmit={submit} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>{t("feynman.title")}</DialogTitle>
        <DialogDescription>{t("feynman.intro")}</DialogDescription>
      </DialogHeader>
      <div className="grid gap-1.5">
        <Label htmlFor="feynman-topic">{t("feynman.topic")}</Label>
        <Input
          id="feynman-topic"
          value={topic}
          maxLength={200}
          onChange={(e) => setTopic(e.target.value)}
        />
      </div>
      <div className="grid gap-1.5">
        <div className="flex items-center justify-between">
          <Label htmlFor="feynman-text">{t("feynman.explain")}</Label>
          {dictation.supported && (
            <Button
              type="button"
              size="sm"
              variant={dictation.listening ? "default" : "ghost"}
              aria-pressed={dictation.listening}
              onClick={dictation.toggle}
            >
              {dictation.listening ? <MicOff className="size-3.5" /> : <Mic className="size-3.5" />}
              {dictation.listening ? t("feynman.stop") : t("feynman.speak")}
            </Button>
          )}
        </div>
        <Textarea
          id="feynman-text"
          rows={6}
          value={text}
          placeholder={t("feynman.placeholder")}
          onChange={(e) => setText(e.target.value)}
        />
      </div>
      {check.isPending && <Skeleton className="h-28 w-full" aria-label={t("feynman.checking")} />}
      {check.error && (
        <p role="alert" className="text-[13px] text-red-600 dark:text-red-400">
          {check.error.message}
        </p>
      )}
      {result && <Checklist r={result} />}
      <DialogFooter className="gap-2">
        {result && result.gaps.length > 0 && ready && (
          <Button type="button" variant="outline" onClick={() => void makeCards()}>
            {t("feynman.makeCards")}
          </Button>
        )}
        <Button
          type="submit"
          disabled={!topic.trim() || text.trim().length < 20 || check.isPending}
        >
          {result ? t("feynman.again") : t("feynman.check")}
        </Button>
      </DialogFooter>
    </form>
  );
}

function Checklist({ r }: { r: FeynmanResult }) {
  return (
    <div className="space-y-3 rounded-xl border p-4" data-testid="feynman-result">
      {r.feedback && <p className="text-sm">{r.feedback}</p>}
      {r.covered.length > 0 && (
        <List title={t("feynman.covered")}>
          {r.covered.map((c) => (
            <li key={c} className="flex gap-2">
              <CircleCheck className="mt-0.5 size-4 shrink-0 text-emerald-600" aria-hidden />
              {c}
            </li>
          ))}
        </List>
      )}
      {r.gaps.length > 0 && (
        <List title={t("feynman.gaps")}>
          {r.gaps.map((g) => (
            <li key={g} className="flex gap-2">
              <CircleDashed className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
              {g}
            </li>
          ))}
        </List>
      )}
      {r.misconceptions.length > 0 && (
        <List title={t("feynman.misconceptions")}>
          {r.misconceptions.map((m) => (
            <li key={m.claim} className="flex gap-2">
              <TriangleAlert className="mt-0.5 size-4 shrink-0 text-amber-600" aria-hidden />
              <span>
                <span className="line-through decoration-muted-foreground/60">{m.claim}</span>{" "}
                <span className="text-muted-foreground">→ {m.correction}</span>
              </span>
            </li>
          ))}
        </List>
      )}
      {r.sources.length > 0 && (
        <p className="text-xs text-muted-foreground">
          {t("feynman.basedOn", { sources: r.sources.join(", ") })}
        </p>
      )}
    </div>
  );
}

function List({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-1.5">
      <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
      <ul className="space-y-1.5 text-sm">{children}</ul>
    </section>
  );
}
