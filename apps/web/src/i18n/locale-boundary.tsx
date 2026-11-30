import { Fragment, type ReactNode } from "react";
import { useLocale } from "./index";

/** Remounts the tree when the UI language changes so every t() call re-evaluates. */
export function LocaleBoundary({ children }: { children: ReactNode }) {
  const locale = useLocale();
  return <Fragment key={locale}>{children}</Fragment>;
}
