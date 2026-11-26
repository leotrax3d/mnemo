import { useSyncExternalStore } from "react";
import { layoutForWidth, type LayoutMode } from "@/lib/layout";

function subscribe(onChange: () => void): () => void {
  window.addEventListener("resize", onChange);
  return () => window.removeEventListener("resize", onChange);
}

const getSnapshot = (): LayoutMode => layoutForWidth(window.innerWidth);
const getServerSnapshot = (): LayoutMode => "desktop";

export function useLayoutMode(): LayoutMode {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
