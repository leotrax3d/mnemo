import { useEffect, useId, useState } from "react";
import { useTheme } from "@/hooks/use-theme";
import { t } from "@/i18n";

let queue: Promise<unknown> = Promise.resolve();

/** mermaid keeps global config, so renders run one at a time with the theme set first. */
async function renderDiagram(id: string, code: string, dark: boolean): Promise<string> {
  const job = queue.then(async () => {
    const { default: mermaid } = await import("mermaid");
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      theme: dark ? "dark" : "neutral",
      fontFamily: "Geist, ui-sans-serif, system-ui, sans-serif",
      // SVG text labels: HTML labels in foreignObject get measured far too wide in this app.
      htmlLabels: false,
      flowchart: { htmlLabels: false },
    });
    const { svg } = await mermaid.render(id, code);
    return svg;
  });
  queue = job.catch(() => undefined);
  return job;
}

/** A mermaid diagram (lazy-loaded). Invalid diagrams show their source and a short error. */
export default function Mermaid({ code }: { code: string }) {
  const { resolvedTheme } = useTheme();
  const rawId = useId();
  const [state, setState] = useState<{ svg?: string; error?: string }>({});

  useEffect(() => {
    let cancelled = false;
    const id = `mermaid-${rawId.replace(/[^a-zA-Z0-9]/g, "")}`;
    renderDiagram(id, code, resolvedTheme === "dark").then(
      (svg) => !cancelled && setState({ svg }),
      (e: unknown) =>
        !cancelled && setState({ error: String((e as Error)?.message ?? e).split("\n")[0] }),
    );
    return () => {
      cancelled = true;
    };
  }, [code, resolvedTheme, rawId]);

  if (state.error) {
    return (
      <figure className="my-4 rounded-lg border">
        <pre className="m-0 border-0">{code}</pre>
        <figcaption className="border-t px-3 py-2 text-xs text-muted-foreground">
          {t("sheet.diagramError", { error: state.error })}
        </figcaption>
      </figure>
    );
  }
  if (!state.svg) return <div className="my-4 h-40 animate-pulse rounded-lg bg-muted" />;
  return (
    <figure
      className="mermaid my-4 flex justify-center overflow-x-auto [&_svg]:h-auto [&_svg]:max-w-full"
      // mermaid output with securityLevel "strict" (sanitized, no scripts or click handlers).
      dangerouslySetInnerHTML={{ __html: state.svg }}
    />
  );
}
