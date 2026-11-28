import { useEffect, useRef } from "react";
import { useActiveWorkspace } from "@/hooks/use-data";
import { useTheme } from "@/hooks/use-theme";
import {
  SHORTCUTS,
  SequenceMatcher,
  eventChord,
  isTypingTarget,
  parseBinding,
  type ShortcutId,
} from "@/lib/shortcuts";
import { currentBindings } from "@/stores/shortcuts";
import { useUiStore } from "@/stores/ui";

/** Focuses the chat composer (after a new chat, or from the palette). */
export function focusComposer(): void {
  requestAnimationFrame(() =>
    document.querySelector<HTMLTextAreaElement>("[data-composer-input]")?.focus(),
  );
}

/**
 * App-wide keyboard shortcuts (palette, help, navigation, tabs). Review keys live in the review
 * session. Plain keys never fire while typing; only Ctrl/⌘ chords marked `inInputs` do.
 */
export function useGlobalShortcuts(): void {
  const { workspace } = useActiveWorkspace();
  const { resolvedTheme, setTheme } = useTheme();
  const latest = useRef({ wsId: workspace?.id, resolvedTheme, setTheme });
  useEffect(() => {
    latest.current = { wsId: workspace?.id, resolvedTheme, setTheme };
  });

  useEffect(() => {
    const matcher = new SequenceMatcher();
    const run = (id: ShortcutId, digit?: number) => {
      const ui = useUiStore.getState();
      const { wsId } = latest.current;
      switch (id) {
        case "palette.open":
          ui.setPalette(ui.palette ? null : { mode: "all" });
          return;
        case "help.open":
          ui.setShortcutsHelp(true);
          return;
        case "theme.toggle":
          latest.current.setTheme(latest.current.resolvedTheme === "dark" ? "light" : "dark");
          return;
        case "nav.workspace":
          ui.setPalette({ mode: "workspaces" });
          return;
        case "nav.review":
          ui.startReview({ scope: null });
          return;
        case "nav.stats":
          ui.setMainView("stats");
          ui.setMobileTab("stats");
          return;
        case "chat.new":
          if (!wsId) return;
          ui.setActiveSession(wsId, null);
          ui.setMobileTab("chat");
          focusComposer();
          return;
        case "canvas.tab": {
          const tabId = wsId ? ui.tabs[wsId]?.ids[(digit ?? 1) - 1] : undefined;
          if (wsId && tabId) ui.openObject(wsId, tabId);
          return;
        }
        default:
          return;
      }
    };

    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing) return;
      const chord = eventChord(e);
      if (!chord) return;
      const typing = isTypingTarget(e.target);
      const bindings = currentBindings();
      const candidates = SHORTCUTS.filter((s) => s.scope === "global")
        .filter((s) => !typing || s.inInputs)
        .map((s) => ({ id: s.id, chords: parseBinding(bindings[s.id]) ?? [] }))
        // In text fields only Ctrl/⌘ chords count, whatever the user remapped.
        .filter((c) => !typing || c.chords.every((ch) => ch.mod));
      const hit = matcher.feed(chord, candidates, Date.now());
      if (hit === null) return;
      e.preventDefault();
      if (hit !== "pending") run(hit.id, hit.digit);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}
