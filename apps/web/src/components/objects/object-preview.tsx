import type { LearningObject } from "@mnemo/core";
import { Badge } from "@/components/ui/badge";

/**
 * Read-only preview of a learning object. Interim until the Phase 4 renderers: it shows the
 * content plainly (Markdown/KaTeX as text) so objects created in chat can be checked at once.
 */
export function ObjectPreview({ object }: { object: LearningObject }) {
  switch (object.type) {
    case "deck":
      return (
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {object.cards.map((c) => (
            <li key={c.id} className="flex flex-col gap-3 rounded-xl border bg-card p-5">
              <Badge variant="secondary" className="font-normal capitalize">
                {c.kind}
              </Badge>
              <p className="text-[15px] leading-snug font-medium whitespace-pre-wrap">{c.front}</p>
              {c.back && (
                <>
                  <hr className="border-dashed" />
                  <p className="text-sm leading-relaxed whitespace-pre-wrap text-muted-foreground">
                    {c.back}
                  </p>
                </>
              )}
            </li>
          ))}
        </ul>
      );
    case "vocab":
      return (
        <ul className="divide-y rounded-xl border">
          {object.entries.map((e) => (
            <li key={e.id} className="grid gap-1 px-4 py-3 sm:grid-cols-2">
              <span className="font-medium">{e.term}</span>
              <span className="text-muted-foreground">{e.translation}</span>
              {e.example && (
                <span className="text-[13px] text-muted-foreground sm:col-span-2">{e.example}</span>
              )}
            </li>
          ))}
        </ul>
      );
    case "mindmap":
      return (
        <div className="rounded-xl border p-5">
          <MindmapNode node={object.root} depth={0} />
        </div>
      );
    case "sheet":
      return (
        <article className="max-w-[720px] space-y-8">
          {object.sections.map((s) => (
            <section key={s.id} className="space-y-2">
              <h2 className="text-lg">{s.heading}</h2>
              <p className="text-sm leading-relaxed whitespace-pre-wrap">{s.markdown}</p>
            </section>
          ))}
        </article>
      );
    case "quiz":
      return (
        <ol className="space-y-4">
          {object.questions.map((q, i) => (
            <li key={q.id} className="rounded-xl border p-5">
              <p className="font-medium">
                {i + 1}. {q.prompt}
              </p>
              {q.options && (
                <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted-foreground">
                  {q.options.map((o, j) => (
                    <li key={j}>{o}</li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ol>
      );
    case "animation":
      return (
        <ol className="space-y-3">
          {object.steps.map((s, i) => (
            <li key={s.id} className="rounded-xl border p-4">
              <p className="font-medium">
                {i + 1}. {s.title}
              </p>
              <p className="mt-1 text-sm text-muted-foreground">{s.text}</p>
            </li>
          ))}
        </ol>
      );
  }
}

interface MapNode {
  id: string;
  label: string;
  note?: string | undefined;
  children: MapNode[];
}

function MindmapNode({ node, depth }: { node: MapNode; depth: number }) {
  return (
    <div className={depth ? "border-l pl-4" : ""}>
      <p className={depth === 0 ? "font-semibold" : "text-sm"}>
        {node.label}
        {node.note && <span className="text-muted-foreground"> · {node.note}</span>}
      </p>
      {node.children.length > 0 && (
        <div className="mt-2 space-y-2">
          {node.children.map((c) => (
            <MindmapNode key={c.id} node={c} depth={depth + 1} />
          ))}
        </div>
      )}
    </div>
  );
}
