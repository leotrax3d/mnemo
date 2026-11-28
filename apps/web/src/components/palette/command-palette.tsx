import type { ChatAction, PaletteResults } from "@mnemo/core";
import { useQuery } from "@tanstack/react-query";
import {
  BarChart3,
  FileText,
  Keyboard,
  MessageSquarePlus,
  Moon,
  Plus,
  Settings,
  Sparkles,
  Target,
} from "lucide-react";
import { useDeferredValue, useState } from "react";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from "@/components/ui/command";
import { focusComposer } from "@/hooks/use-global-shortcuts";
import { useAgentSend } from "@/hooks/use-agent-send";
import { useActiveWorkspace, useObjects, useWorkspaces } from "@/hooks/use-data";
import { useTheme } from "@/hooks/use-theme";
import { t } from "@/i18n";
import { api } from "@/lib/api";
import { OBJECT_ICONS, WORKSPACE_DOT, typeLabel } from "@/lib/objects";
import { formatBinding } from "@/lib/shortcuts";
import { cn } from "@/lib/utils";
import { useBindings } from "@/stores/shortcuts";
import { useUiStore } from "@/stores/ui";

/** Strips FTS snippet markers for display. */
function plainSnippet(s: string): string {
  return s.replace(/\*\*/g, "").replace(/\s+/g, " ").trim();
}

/** Chat actions offered for the open object. */
const OBJECT_ACTIONS: {
  action: ChatAction;
  label: "palette.makeCards" | "palette.makeQuiz" | "palette.makeMindmap";
}[] = [
  { action: "make-flashcards", label: "palette.makeCards" },
  { action: "make-quiz", label: "palette.makeQuiz" },
  { action: "make-mindmap", label: "palette.makeMindmap" },
];

/** Ctrl/⌘+K: search everything, switch workspace, start review, create, chat actions, settings. */
export function CommandPalette() {
  const state = useUiStore((s) => s.palette);
  const setPalette = useUiStore((s) => s.setPalette);
  return (
    <CommandDialog
      open={Boolean(state)}
      onOpenChange={(o) => !o && setPalette(null)}
      title={t("palette.title")}
      description={t("palette.description")}
    >
      {state && <PaletteBody mode={state.mode} close={() => setPalette(null)} />}
    </CommandDialog>
  );
}

function PaletteBody({ mode, close }: { mode: "all" | "workspaces"; close: () => void }) {
  const [query, setQuery] = useState("");
  const q = useDeferredValue(query.trim());
  const ui = useUiStore.getState;
  const bindings = useBindings();
  const { workspace } = useActiveWorkspace();
  const wsId = workspace?.id;
  const { data: workspaces } = useWorkspaces();
  const { data: objects } = useObjects(wsId);
  const tabs = useUiStore((s) => (wsId ? s.tabs[wsId] : undefined));
  const activeObject = objects?.find((o) => o.id === tabs?.active);
  const { send, ready } = useAgentSend(wsId);
  const { resolvedTheme, setTheme } = useTheme();

  const search = useQuery({
    queryKey: ["palette", q],
    queryFn: () => api<PaletteResults>("GET", `/palette?q=${encodeURIComponent(q)}&limit=6`),
    enabled: mode === "all" && q.length >= 2,
    staleTime: 10_000,
  });

  const run = (fn: () => void) => () => {
    close();
    fn();
  };
  const openObject = (ws: string, id: string) => {
    if (ws !== ui().activeWorkspaceId) ui().setWorkspace(ws);
    ui().openObject(ws, id);
  };
  const short = (id: Parameters<typeof formatBinding>[0]) => formatBinding(id);
  const hits = search.data;
  // Server hits are already ranked; keep them visible whatever cmdk's own filter thinks.
  const keep = `${q} `;

  return (
    <>
      <CommandInput
        value={query}
        onValueChange={setQuery}
        placeholder={mode === "workspaces" ? t("palette.placeholderWs") : t("palette.placeholder")}
      />
      <CommandList data-testid="palette-list">
        <CommandEmpty>{search.isFetching ? t("common.loading") : t("palette.empty")}</CommandEmpty>

        <CommandGroup heading={t("palette.workspaces")}>
          {workspaces?.map((w) => (
            <CommandItem
              key={w.id}
              value={`workspace ${w.name}`}
              onSelect={run(() => ui().setWorkspace(w.id))}
            >
              <span className={cn("size-2 rounded-full", WORKSPACE_DOT[w.color])} aria-hidden />
              {w.name}
              {w.id === wsId && <CommandShortcut>{t("palette.current")}</CommandShortcut>}
            </CommandItem>
          ))}
        </CommandGroup>

        {mode === "all" && (
          <>
            {objects && objects.length > 0 && (
              <CommandGroup heading={t("palette.objects")}>
                {objects.map((o) => {
                  const Icon = OBJECT_ICONS[o.type];
                  return (
                    <CommandItem
                      key={o.id}
                      value={`object ${o.title} ${typeLabel(o.type)} ${o.id}`}
                      onSelect={run(() => wsId && openObject(wsId, o.id))}
                    >
                      <Icon />
                      <span className="truncate">{o.title}</span>
                      <CommandShortcut>{typeLabel(o.type)}</CommandShortcut>
                    </CommandItem>
                  );
                })}
              </CommandGroup>
            )}

            {hits && hits.items.length > 0 && (
              <CommandGroup heading={t("palette.items")}>
                {hits.items.map((h) => {
                  const Icon = OBJECT_ICONS[h.type];
                  return (
                    <CommandItem
                      key={`${h.objectId}:${h.itemId}`}
                      value={`${keep}item ${h.objectId} ${h.itemId}`}
                      keywords={[q]}
                      onSelect={run(() => openObject(h.workspaceId, h.objectId))}
                    >
                      <Icon />
                      <span className="min-w-0 flex-1 truncate">{plainSnippet(h.snippet)}</span>
                      <CommandShortcut className="max-w-32 truncate">
                        {h.objectTitle}
                      </CommandShortcut>
                    </CommandItem>
                  );
                })}
              </CommandGroup>
            )}

            {hits && hits.sources.length > 0 && (
              <CommandGroup heading={t("palette.sources")}>
                {hits.sources.map((h) => (
                  <CommandItem
                    key={`${h.sourceId}:${h.chunk}`}
                    value={`${keep}source ${h.sourceId} ${h.chunk}`}
                    keywords={[q]}
                    onSelect={run(() => {
                      if (h.workspaceId !== wsId) ui().setWorkspace(h.workspaceId);
                      ui().setMobileTab("chat");
                      void send({
                        text: t("palette.askSource", { title: h.title }),
                        sources: [h.sourceId],
                      });
                    })}
                  >
                    <FileText />
                    <span className="min-w-0 flex-1 truncate">{plainSnippet(h.snippet)}</span>
                    <CommandShortcut className="max-w-32 truncate">{h.title}</CommandShortcut>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}

            {activeObject && ready && (
              <CommandGroup heading={t("palette.chatActions", { title: activeObject.title })}>
                {OBJECT_ACTIONS.filter((a) => !activeObject.type.startsWith(a.action.slice(5))).map(
                  (a) => (
                    <CommandItem
                      key={a.action}
                      value={`chat ${t(a.label)} ${activeObject.title}`}
                      onSelect={run(() => {
                        ui().setMobileTab("chat");
                        void send({
                          text: t(a.label) + `: ${activeObject.title}`,
                          action: a.action,
                          args: { objectId: activeObject.id },
                        });
                      })}
                    >
                      <Sparkles />
                      {t(a.label)}
                    </CommandItem>
                  ),
                )}
              </CommandGroup>
            )}

            <CommandGroup heading={t("palette.commands")}>
              <CommandItem
                value={t("palette.startReview")}
                onSelect={run(() => ui().startReview({ scope: null }))}
              >
                <Target />
                {t("palette.startReview")}
                <CommandShortcut>{short(bindings["nav.review"])}</CommandShortcut>
              </CommandItem>
              {wsId && (
                <CommandItem
                  value="review workspace"
                  onSelect={run(() => ui().startReview({ scope: wsId }))}
                >
                  <Target />
                  {t("palette.reviewWorkspace", { name: workspace?.name ?? "" })}
                </CommandItem>
              )}
              {wsId && (
                <CommandItem
                  value={`${t("newObject.title")} create`}
                  onSelect={run(() => ui().setNewObject({}))}
                >
                  <Plus />
                  {t("newObject.title")}
                </CommandItem>
              )}
              {wsId && (
                <CommandItem
                  value={t("keys.newChat")}
                  onSelect={run(() => {
                    ui().setActiveSession(wsId, null);
                    ui().setMobileTab("chat");
                    focusComposer();
                  })}
                >
                  <MessageSquarePlus />
                  {t("keys.newChat")}
                  <CommandShortcut>{short(bindings["chat.new"])}</CommandShortcut>
                </CommandItem>
              )}
              <CommandItem
                value={t("keys.stats")}
                onSelect={run(() => {
                  ui().setMainView("stats");
                  ui().setMobileTab("stats");
                })}
              >
                <BarChart3 />
                {t("keys.stats")}
                <CommandShortcut>{short(bindings["nav.stats"])}</CommandShortcut>
              </CommandItem>
              <CommandItem
                value={`${t("palette.settings")} preferences`}
                onSelect={run(() => ui().openSettings())}
              >
                <Settings />
                {t("palette.settings")}
              </CommandItem>
              <CommandItem
                value={`${t("keys.theme")} theme light`}
                onSelect={run(() => setTheme(resolvedTheme === "dark" ? "light" : "dark"))}
              >
                <Moon />
                {t("keys.theme")}
                <CommandShortcut>{short(bindings["theme.toggle"])}</CommandShortcut>
              </CommandItem>
              <CommandItem
                value={`${t("keys.title")} help`}
                onSelect={run(() => ui().setShortcutsHelp(true))}
              >
                <Keyboard />
                {t("keys.title")}
                <CommandShortcut>{short(bindings["help.open"])}</CommandShortcut>
              </CommandItem>
            </CommandGroup>
          </>
        )}
      </CommandList>
    </>
  );
}
