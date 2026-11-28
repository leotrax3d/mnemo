import { RotateCcw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/palette/kbd";
import { t, type MessageKey } from "@/i18n";
import {
  SEQUENCE_MS,
  SHORTCUTS,
  bindingProblem,
  chordToString,
  conflicts,
  eventChord,
  resolveBindings,
  type Chord,
  type ShortcutDef,
  type ShortcutId,
} from "@/lib/shortcuts";
import { cn } from "@/lib/utils";
import { useBindings, useShortcutStore } from "@/stores/shortcuts";

const GROUPS: { id: ShortcutDef["group"]; label: MessageKey }[] = [
  { id: "general", label: "keys.groupGeneral" },
  { id: "navigation", label: "keys.groupNavigation" },
  { id: "canvas", label: "keys.groupCanvas" },
  { id: "review", label: "keys.groupReview" },
];

/** Settings → Keyboard: every shortcut, remappable (stored per device). */
export function KeyboardPage() {
  const bindings = useBindings();
  const overrides = useShortcutStore((s) => s.overrides);
  const setBinding = useShortcutStore((s) => s.setBinding);
  const reset = useShortcutStore((s) => s.reset);
  const [recording, setRecording] = useState<ShortcutId | null>(null);
  const [error, setError] = useState<{ id: ShortcutId; text: string } | null>(null);

  const save = (def: ShortcutDef, binding: string) => {
    setRecording(null);
    const problem = bindingProblem(binding, def);
    if (problem) {
      setError({ id: def.id, text: t(`keys.problem.${problem}` as MessageKey) });
      return;
    }
    const clash = conflicts(resolveBindings({ ...overrides, [def.id]: binding })).find((pair) =>
      pair.includes(def.id),
    );
    if (clash) {
      const other = SHORTCUTS.find((s) => s.id === (clash[0] === def.id ? clash[1] : clash[0]));
      setError({ id: def.id, text: t("keys.conflict", { other: other ? t(other.label) : "" }) });
      return;
    }
    setError(null);
    setBinding(def.id, binding);
  };

  return (
    <div className="space-y-6" data-testid="keyboard-page">
      <div className="flex items-start gap-3">
        <p className="flex-1 text-[13px] text-muted-foreground">{t("keys.settingsIntro")}</p>
        <Button
          variant="outline"
          size="sm"
          disabled={Object.keys(overrides).length === 0}
          onClick={() => {
            reset();
            setError(null);
          }}
        >
          <RotateCcw />
          {t("keys.resetAll")}
        </Button>
      </div>
      {GROUPS.map((g) => (
        <section key={g.id} className="space-y-1">
          <h3 className="text-xs font-medium text-muted-foreground">{t(g.label)}</h3>
          <ul className="divide-y rounded-lg border">
            {SHORTCUTS.filter((s) => s.group === g.id).map((def) => (
              <li key={def.id} className="px-3 py-2" data-testid={`key-row-${def.id}`}>
                <div className="flex min-h-9 flex-wrap items-center gap-2">
                  <span className="min-w-40 flex-1 text-sm">{t(def.label)}</span>
                  {recording === def.id ? (
                    <Recorder onDone={(b) => save(def, b)} onCancel={() => setRecording(null)} />
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setError(null);
                        setRecording(def.id);
                      }}
                      className="rounded-md px-1 py-0.5 outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50"
                      aria-label={t("keys.change", { action: t(def.label) })}
                    >
                      <Kbd binding={bindings[def.id]} />
                    </button>
                  )}
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className={cn(!overrides[def.id] && "invisible")}
                    aria-label={t("keys.reset", { action: t(def.label) })}
                    onClick={() => reset(def.id)}
                  >
                    <RotateCcw />
                  </Button>
                </div>
                {error?.id === def.id && (
                  <p role="alert" className="pt-1 text-[13px] text-red-600 dark:text-red-400">
                    {error.text}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

/**
 * Listens for the new shortcut: one chord, or two within a second (a sequence like "g w").
 * Esc as the first key cancels.
 */
function Recorder({ onDone, onCancel }: { onDone: (b: string) => void; onCancel: () => void }) {
  const chords = useRef<Chord[]>([]);
  const [shown, setShown] = useState("");
  // Callbacks via a ref: re-rendering (showing the first key) must not reset the timer.
  const cb = useRef({ onDone, onCancel });
  useEffect(() => {
    cb.current = { onDone, onCancel };
  });
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = () => cb.current.onDone(chords.current.map(chordToString).join(" "));
    const onKey = (e: KeyboardEvent) => {
      const chord = eventChord(e);
      if (!chord) return;
      e.preventDefault();
      e.stopPropagation();
      if (chord.key === "escape") {
        // Esc first cancels; after one key it saves that key alone.
        clearTimeout(timer);
        if (chords.current.length === 0) cb.current.onCancel();
        else finish();
        return;
      }
      chords.current.push(chord);
      setShown(chords.current.map(chordToString).join(" "));
      clearTimeout(timer);
      if (chords.current.length >= 2 || chord.mod || chord.alt) finish();
      else timer = setTimeout(finish, SEQUENCE_MS);
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("keydown", onKey, true);
    };
  }, []);
  return (
    <span
      className="rounded-md border border-dashed border-primary px-2 py-1 text-[13px] text-muted-foreground"
      aria-live="polite"
      data-testid="key-recorder"
    >
      {shown ? <Kbd binding={shown} /> : t("keys.pressKeys")}
    </span>
  );
}
