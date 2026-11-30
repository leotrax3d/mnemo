import type { ExamDto, GradeScale, ObjectType, ProviderId } from "@mnemo/core";
import { create } from "zustand";
import { persist } from "zustand/middleware";

export type MobileTab = "chat" | "library" | "review" | "stats";
/** Desktop/tablet right panel: open objects, a review session, or stats. */
export type MainView = "canvas" | "review" | "stats";
/** A running mixed review: all workspaces (null) or one workspace id. */
export type ReviewRun =
  | { scope: string | null; durationSeconds?: never }
  | { scope: string; durationSeconds: number }
  | null;

export interface CanvasTabs {
  ids: string[];
  active: string | null;
}

interface UiState {
  sidebarCollapsed: boolean;
  mobileTab: MobileTab;
  activeWorkspaceId: string | null;
  /** Open canvas tabs per workspace. */
  tabs: Record<string, CanvasTabs>;
  canvasOpen: Record<string, boolean>;
  setCanvasOpen: (workspace: string, open: boolean) => void;
  /** Selected chat per workspace (null: a new chat starts on the next message). */
  activeSession: Record<string, string | null>;
  /** Provider + model for the next new chat; falls back to the server's default. */
  nextChat: { provider: ProviderId; model: string | null } | null;
  settingsOpen: boolean;
  /** Settings tab to show when it opens. */
  settingsPage: string;
  openSettings: (page?: string) => void;
  /** Command palette (null: closed). `workspaces` shows only the workspace switcher. */
  palette: { mode: "all" | "workspaces" } | null;
  setPalette: (p: { mode: "all" | "workspaces" } | null) => void;
  /** Keyboard shortcut cheat sheet. */
  shortcutsHelp: boolean;
  setShortcutsHelp: (open: boolean) => void;
  /** "New object" dialog (null: closed); `type` preselects one. */
  newObject: { type?: ObjectType } | null;
  setNewObject: (v: { type?: ObjectType } | null) => void;
  /** First-run setup wizard (also opened from Settings). */
  setupOpen: boolean;
  /** Study plan dialog for this workspace (null: closed). */
  planWorkspace: string | null;
  setPlanWorkspace: (ws: string | null) => void;
  examSetupOpen: boolean;
  /** Feynman mode dialog (null: closed). */
  feynman: { wsId: string; topic: string } | null;
  setFeynman: (f: { wsId: string; topic: string } | null) => void;
  setExamSetupOpen: (open: boolean) => void;
  /** A running exam simulation (full screen). */
  examRun: { exam: ExamDto; scale: GradeScale } | null;
  setExamRun: (run: { exam: ExamDto; scale: GradeScale } | null) => void;
  setSetupOpen: (open: boolean) => void;
  /** Phone: an object opened from a chip shows full screen. */
  phoneObjectOpen: boolean;
  mainView: MainView;
  reviewRun: ReviewRun;
  setMainView: (v: MainView) => void;
  /** Starts (or ends, with null) a mixed review and shows it. */
  startReview: (run: ReviewRun) => void;
  toggleSidebar: () => void;
  setMobileTab: (tab: MobileTab) => void;
  setWorkspace: (id: string | null) => void;
  openObject: (ws: string, id: string) => void;
  closeObject: (ws: string, id: string) => void;
  setActiveTab: (ws: string, id: string) => void;
  setActiveSession: (ws: string, sid: string | null) => void;
  setNextChat: (v: { provider: ProviderId; model: string | null }) => void;
  setSettingsOpen: (open: boolean) => void;
  setPhoneObjectOpen: (open: boolean) => void;
}

/** Pure tab helpers, exported for tests. */
export function withOpened(t: CanvasTabs | undefined, id: string): CanvasTabs {
  const ids = t?.ids.includes(id) ? t.ids : [...(t?.ids ?? []), id];
  return { ids, active: id };
}

export function withClosed(t: CanvasTabs | undefined, id: string): CanvasTabs {
  if (!t) return { ids: [], active: null };
  const i = t.ids.indexOf(id);
  const ids = t.ids.filter((x) => x !== id);
  const active = t.active === id ? (ids[Math.min(i, ids.length - 1)] ?? null) : t.active;
  return { ids, active };
}

/** UI-only state (layout, navigation). Server data goes through TanStack Query. */
export const useUiStore = create<UiState>()(
  persist(
    (set) => ({
      sidebarCollapsed: false,
      mobileTab: "chat",
      activeWorkspaceId: null,
      tabs: {},
      canvasOpen: {},
      setCanvasOpen: (ws, open) => set((s) => ({ canvasOpen: { ...s.canvasOpen, [ws]: open } })),
      activeSession: {},
      nextChat: null,
      settingsOpen: false,
      settingsPage: "providers",
      openSettings: (page = "providers") => set({ settingsOpen: true, settingsPage: page }),
      palette: null,
      setPalette: (palette) => set({ palette }),
      shortcutsHelp: false,
      setShortcutsHelp: (shortcutsHelp) => set({ shortcutsHelp }),
      newObject: null,
      setNewObject: (newObject) => set({ newObject }),
      setupOpen: false,
      planWorkspace: null,
      setPlanWorkspace: (planWorkspace) => set({ planWorkspace }),
      examSetupOpen: false,
      feynman: null,
      setFeynman: (feynman) => set({ feynman }),
      setExamSetupOpen: (examSetupOpen) => set({ examSetupOpen }),
      examRun: null,
      setExamRun: (examRun) => set({ examRun, examSetupOpen: false }),
      setSetupOpen: (setupOpen) => set({ setupOpen }),
      phoneObjectOpen: false,
      mainView: "canvas",
      reviewRun: null,
      setMainView: (mainView) => set({ mainView }),
      startReview: (reviewRun) =>
        set(
          reviewRun
            ? { reviewRun, mainView: "review", mobileTab: "review", phoneObjectOpen: false }
            : { reviewRun },
        ),
      toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
      setMobileTab: (mobileTab) => set({ mobileTab, phoneObjectOpen: false }),
      setWorkspace: (activeWorkspaceId) =>
        set({ activeWorkspaceId, phoneObjectOpen: false, mainView: "canvas" }),
      openObject: (ws, id) =>
        set((s) => ({
          tabs: { ...s.tabs, [ws]: withOpened(s.tabs[ws], id) },
          canvasOpen: { ...s.canvasOpen, [ws]: true },
          phoneObjectOpen: true,
          mainView: "canvas",
        })),
      closeObject: (ws, id) =>
        set((s) => {
          const tabs = withClosed(s.tabs[ws], id);
          return {
            tabs: { ...s.tabs, [ws]: tabs },
            ...(s.tabs[ws]?.ids.includes(id) && tabs.ids.length === 0
              ? { canvasOpen: { ...s.canvasOpen, [ws]: false } }
              : {}),
          };
        }),
      setActiveTab: (ws, id) =>
        set((s) => ({ tabs: { ...s.tabs, [ws]: { ids: s.tabs[ws]?.ids ?? [id], active: id } } })),
      setActiveSession: (ws, sid) =>
        set((s) => ({ activeSession: { ...s.activeSession, [ws]: sid } })),
      setNextChat: (nextChat) => set({ nextChat }),
      setSettingsOpen: (settingsOpen) => set({ settingsOpen }),
      setPhoneObjectOpen: (phoneObjectOpen) => set({ phoneObjectOpen }),
    }),
    {
      name: "mnemo-ui",
      partialize: (s) => ({
        sidebarCollapsed: s.sidebarCollapsed,
        activeWorkspaceId: s.activeWorkspaceId,
        tabs: s.tabs,
        canvasOpen: s.canvasOpen,
        activeSession: s.activeSession,
        nextChat: s.nextChat,
      }),
    },
  ),
);
