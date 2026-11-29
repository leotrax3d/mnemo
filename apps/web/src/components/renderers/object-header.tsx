import type { ObjectType, PaletteHue } from "@mnemo/core";
import type { ReactNode } from "react";
import { OBJECT_ICONS } from "@/lib/objects";
import { cn } from "@/lib/utils";
import { ExportMenu } from "./export-menu";

export interface HeaderInfo {
  type: ObjectType;
  title: string;
  workspaceHue?: PaletteHue;
  /** "Deck · 24 cards"; renderers may append their own parts. */
  meta?: string;
  /** Quality badge or other trailing info. */
  badge?: ReactNode;
  /** `/api/…/objects/:id/export`: shows the Export menu (not in the dev gallery). */
  exportBase?: string;
}

/** Title row of a renderer: icon + title, meta line, actions on the right. */
export function ObjectHeader({
  info,
  extraMeta,
  actions,
  className,
}: {
  info: HeaderInfo;
  extraMeta?: string[];
  actions?: ReactNode;
  className?: string;
}) {
  const Icon = OBJECT_ICONS[info.type];
  const meta = [info.meta, ...(extraMeta ?? [])].filter(Boolean).join(" · ");
  return (
    <header className={cn("flex flex-wrap items-start gap-x-3 gap-y-4", className)}>
      <div className="min-w-0 flex-1 basis-64">
        <h1 className="flex items-center gap-2 text-2xl">
          <Icon className="size-5 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden />
          <span className="truncate">{info.title}</span>
        </h1>
        {(meta || info.badge) && (
          <div className="mt-1 flex flex-wrap items-center gap-2 text-[13px] text-muted-foreground">
            {meta && <span>{meta}</span>}
            {info.badge}
          </div>
        )}
      </div>
      {(actions || info.exportBase) && (
        <div className="flex flex-wrap items-center gap-2">
          {actions}
          {info.exportBase && (
            <ExportMenu type={info.type} base={info.exportBase} title={info.title} />
          )}
        </div>
      )}
    </header>
  );
}

/** Standard padded page for list-like renderers. */
export function RendererPage({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("px-5 py-6 sm:px-8 sm:py-8", className)}>{children}</div>;
}
