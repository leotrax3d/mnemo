import { create } from "zustand";
import { persist } from "zustand/middleware";
import { resolveBindings, type Bindings, type ShortcutId } from "@/lib/shortcuts";

interface ShortcutState {
  /** Only the user's changes; defaults come from SHORTCUTS. Per device (keyboards differ). */
  overrides: Partial<Record<ShortcutId, string>>;
  setBinding: (id: ShortcutId, binding: string) => void;
  reset: (id?: ShortcutId) => void;
}

export const useShortcutStore = create<ShortcutState>()(
  persist(
    (set) => ({
      overrides: {},
      setBinding: (id, binding) => set((s) => ({ overrides: { ...s.overrides, [id]: binding } })),
      reset: (id) =>
        set((s) => {
          if (!id) return { overrides: {} };
          return {
            overrides: Object.fromEntries(Object.entries(s.overrides).filter(([k]) => k !== id)),
          };
        }),
    }),
    { name: "mnemo-shortcuts" },
  ),
);

/** Current bindings (defaults + overrides). */
export function useBindings(): Bindings {
  const overrides = useShortcutStore((s) => s.overrides);
  return resolveBindings(overrides);
}

export function currentBindings(): Bindings {
  return resolveBindings(useShortcutStore.getState().overrides);
}
