import "katex/dist/katex.min.css";
import { CircleAlert, Info, Lightbulb, TriangleAlert, type LucideIcon } from "lucide-react";
import { lazy, Suspense, type ComponentProps, type ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import rehypeKatex from "rehype-katex";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import { Skeleton } from "@/components/ui/skeleton";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { remarkCallouts, type CalloutKind } from "./callouts";

const Mermaid = lazy(() => import("./mermaid"));

const CALLOUT_ICON: Record<CalloutKind, LucideIcon> = {
  note: Info,
  tip: Lightbulb,
  warning: TriangleAlert,
  important: CircleAlert,
};

function Callout({ kind, children }: { kind: CalloutKind; children: ReactNode }) {
  const Icon = CALLOUT_ICON[kind];
  return (
    <div
      data-callout={kind}
      role="note"
      className="callout my-4 flex break-inside-avoid gap-3 rounded-lg border bg-card px-4 py-3"
    >
      <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
      <div className="min-w-0 flex-1 space-y-2 [&>*]:my-0">
        <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
          {t(`callout.${kind}`)}
        </p>
        {children}
      </div>
    </div>
  );
}

function codeLang(node: unknown): string | null {
  const first = (node as { children?: { properties?: { className?: unknown } }[] } | undefined)
    ?.children?.[0];
  const cls = first?.properties?.className;
  const list = Array.isArray(cls) ? cls.map(String) : [];
  const lang = list.find((c) => c.startsWith("language-"));
  return lang ? lang.slice("language-".length) : null;
}

const components: Components = {
  blockquote({ node: _node, children, ...props }) {
    const kind = (props as Record<string, unknown>)["data-callout"] as CalloutKind | undefined;
    if (kind) return <Callout kind={kind}>{children}</Callout>;
    return <blockquote {...props}>{children}</blockquote>;
  },
  pre({ node, children, ...props }) {
    if (codeLang(node) === "mermaid") return <>{children}</>;
    return <pre {...props}>{children}</pre>;
  },
  code({ node: _node, className, children, ...props }) {
    if (className?.includes("language-mermaid")) {
      return (
        <Suspense fallback={<Skeleton className="my-4 h-40 w-full" />}>
          <Mermaid code={String(children).trim()} />
        </Suspense>
      );
    }
    return (
      <code className={className} {...props}>
        {children}
      </code>
    );
  },
  a({ node: _node, ...props }) {
    return <a {...props} target="_blank" rel="noreferrer noopener" />;
  },
  img({ node: _node, alt, ...props }) {
    return <img alt={alt ?? ""} loading="lazy" {...props} />;
  },
};

const remarkPlugins: ComponentProps<typeof ReactMarkdown>["remarkPlugins"] = [
  remarkGfm,
  remarkMath,
  remarkCallouts,
];
const rehypePlugins: ComponentProps<typeof ReactMarkdown>["rehypePlugins"] = [
  [rehypeKatex, { throwOnError: false, strict: "ignore" }],
];

/**
 * Markdown with GFM, KaTeX math, callouts and mermaid diagrams. Raw HTML is not rendered:
 * content comes from agents and sources and is treated as untrusted.
 */
export function Markdown({
  children,
  className,
  size = "base",
}: {
  children: string;
  className?: string;
  /** `base` for sheets, `card` for flashcards (larger, tighter). */
  size?: "base" | "card" | "sm";
}) {
  return (
    <div className={cn("md", size === "card" && "md-card", size === "sm" && "md-sm", className)}>
      <ReactMarkdown
        remarkPlugins={remarkPlugins}
        rehypePlugins={rehypePlugins}
        components={components}
        skipHtml
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}
