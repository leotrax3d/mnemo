import { create } from "zustand";
import { persist } from "zustand/middleware";

export type MobileTab = "chat" | "library" | "review" | "stats";

interface UiState {
  sidebarCollapsed: boolean;
  mobileTab: MobileTab;
  toggleSidebar: () => void;
  setMobileTab: (tab: MobileTab) => void;
}

/** UI-only state (layout, navigation). Server data goes through TanStack Query. */
export const useUiStore = create<UiState>()(
  persist(
    (set) => ({
      sidebarCollapsed: false,
      mobileTab: "chat",
      toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
      setMobileTab: (mobileTab) => set({ mobileTab }),
    }),
    {
      name: "mnemo-ui",
      partialize: (s) => ({ sidebarCollapsed: s.sidebarCollapsed }),
    },
  ),
);
