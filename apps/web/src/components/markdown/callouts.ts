/** GitHub-style callouts: a blockquote starting with `[!NOTE]`, `[!TIP]`, `[!WARNING]` or `[!IMPORTANT]`. */
export const CALLOUT_KINDS = ["note", "tip", "warning", "important"] as const;
export type CalloutKind = (typeof CALLOUT_KINDS)[number];

const MARKER = /^\[!(NOTE|TIP|WARNING|IMPORTANT)\][ \t]*\n?/i;

interface MdNode {
  type: string;
  value?: string;
  children?: MdNode[];
  data?: { hProperties?: Record<string, unknown> };
}

/** Reads and strips the marker; returns the callout kind or null. Mutates the blockquote. */
export function takeCallout(blockquote: MdNode): CalloutKind | null {
  const para = blockquote.children?.[0];
  const first = para?.type === "paragraph" ? para.children?.[0] : undefined;
  if (!para || first?.type !== "text" || typeof first.value !== "string") return null;
  const m = MARKER.exec(first.value);
  if (!m?.[1]) return null;
  first.value = first.value.slice(m[0].length);
  if (!first.value) para.children?.shift();
  if (!para.children?.length) blockquote.children?.shift();
  return m[1].toLowerCase() as CalloutKind;
}

/** remark plugin: marks callout blockquotes with `data-callout="<kind>"`. */
export function remarkCallouts() {
  const walk = (node: MdNode) => {
    if (node.type === "blockquote") {
      const kind = takeCallout(node);
      if (kind) node.data = { ...node.data, hProperties: { "data-callout": kind } };
    }
    node.children?.forEach(walk);
  };
  return (tree: MdNode) => walk(tree);
}
