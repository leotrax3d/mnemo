import "@xyflow/react/dist/base.css";
import type { Mindmap } from "@mnemo/core";
import {
  Background,
  BackgroundVariant,
  Handle,
  NodeToolbar,
  Panel,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import { Copy, ListPlus, Maximize, Minus, Pencil, Plus, Trash2 } from "lucide-react";
import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { useTheme } from "@/hooks/use-theme";
import { t } from "@/i18n";
import { addedIds, findNode, nodeIds, visibleTree, type FlatNode } from "@/lib/mindmap";
import { cn } from "@/lib/utils";
import { useRendererEnv } from "../env";
import { ObjectHeader, type HeaderInfo } from "../object-header";
import { layoutMindmap, type Placed } from "./layout";

interface MindData extends Record<string, unknown> {
  node: FlatNode;
  side: Placed["side"];
  flashing: boolean;
}
type MindNodeType = Node<MindData, "mind">;

/** Actions for node components (avoids rebuilding nodes for every callback change). */
interface MapActions {
  editing: string | null;
  setEditing: (id: string | null) => void;
  rename: (id: string, label: string) => void;
  toggle: (id: string) => void;
  expand: ((id: string) => void) | null;
  makeCards: ((id: string) => void) | null;
  addChild: (id: string) => void;
  remove: (id: string) => void;
}
const ActionsContext = createContext<MapActions | null>(null);
const useActions = () => {
  const a = useContext(ActionsContext);
  if (!a) throw new Error("missing mind map actions");
  return a;
};

const nodeTypes = { mind: MindNode };

/** Mind map: ELK auto layout, collapse/expand, inline rename and a floating node toolbar. */
export function MindmapView({ object, header }: { object: Mindmap; header: HeaderInfo }) {
  const env = useRendererEnv();
  return (
    <div className="flex h-full min-h-[520px] flex-col" data-testid="mindmap">
      <ObjectHeader
        info={header}
        className="px-5 py-5 sm:px-8"
        actions={
          env.ask && object.root.children.length > 0 ? (
            <Button
              variant="outline"
              onClick={() =>
                void env.ask?.({
                  action: "make-flashcards",
                  text: t("mindmap.askMapCards", { id: object.id, title: object.title }),
                })
              }
            >
              <Copy />
              {t("mindmap.makeCardsFromMap")}
            </Button>
          ) : undefined
        }
      />
      <div className="relative min-h-[420px] flex-1 border-t">
        <div className="absolute inset-0">
          <ReactFlowProvider>
            <MapCanvas object={object} />
          </ReactFlowProvider>
        </div>
      </div>
    </div>
  );
}

function MapCanvas({ object }: { object: Mindmap }) {
  const env = useRendererEnv();
  const { resolvedTheme } = useTheme();
  const flow = useReactFlow();
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [selected, setSelected] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [flash, setFlash] = useState<Set<string>>(() => new Set());
  const [placed, setPlaced] = useState<Placed[] | null>(null);
  const prevIds = useRef<Set<string> | null>(null);
  const fitted = useRef(false);
  const root = object.root;

  // Flash new nodes for 2 s and make sure their parents are expanded.
  useEffect(() => {
    const ids = nodeIds(root);
    const added = addedIds(prevIds.current, ids);
    prevIds.current = ids;
    if (!added.length) return;
    setFlash(new Set(added));
    setCollapsed((c) => {
      const next = new Set(c);
      const open = (n: typeof root): boolean => {
        const hit = n.children.some((ch) => added.includes(ch.id) || open(ch));
        if (hit) next.delete(n.id);
        return hit;
      };
      open(root);
      return next;
    });
    const timer = setTimeout(() => setFlash(new Set()), 2000);
    return () => clearTimeout(timer);
  }, [root]);

  const tree = useMemo(() => visibleTree(root, collapsed), [root, collapsed]);
  const shape = JSON.stringify(tree.nodes.map((n) => [n.id, n.label, n.parentId]));

  useEffect(() => {
    let cancelled = false;
    layoutMindmap(root, tree.nodes, tree.edges).then(
      (p) => !cancelled && setPlaced(p),
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
    // Re-layout only when the visible structure or labels change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shape]);

  useEffect(() => {
    if (placed && !fitted.current) {
      fitted.current = true;
      requestAnimationFrame(() => void flow.fitView({ padding: 0.2, maxZoom: 1.1 }));
    }
  }, [placed, flow]);

  const flat = new Map(tree.nodes.map((n) => [n.id, n]));
  const nodes: MindNodeType[] = (placed ?? []).flatMap((p) => {
    const n = flat.get(p.id);
    if (!n) return [];
    return [
      {
        id: p.id,
        type: "mind" as const,
        position: { x: p.x, y: p.y },
        width: p.width,
        height: p.height,
        selected: p.id === selected,
        draggable: false,
        data: { node: n, side: p.side, flashing: flash.has(p.id) },
      },
    ];
  });
  const sideById = new Map((placed ?? []).map((p) => [p.id, p.side]));
  const edges: Edge[] = tree.edges.flatMap((e) =>
    sideById.has(e.target)
      ? [
          {
            ...e,
            type: "default",
            sourceHandle: sideById.get(e.target) === "left" ? "l" : "r",
            targetHandle: sideById.get(e.target) === "left" ? "tr" : "tl",
            className: "mm-edge",
            selectable: false,
            focusable: false,
          },
        ]
      : [],
  );

  const actions: MapActions = {
    editing,
    setEditing,
    rename: (id, label) => {
      setEditing(null);
      const current = findNode(root, id);
      if (label.trim() && current && label.trim() !== current.label) {
        void env.patch.update([{ id, label: label.trim() }]).catch(() => undefined);
      }
    },
    toggle: (id) =>
      setCollapsed((c) => {
        const next = new Set(c);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      }),
    expand: env.ask
      ? (id) => {
          const n = findNode(root, id);
          void env.ask?.({
            action: "expand-node",
            args: { objectId: object.id, nodeId: id },
            text: n ? t("mindmap.askExpand", { label: n.label }) : "",
          });
        }
      : null,
    makeCards: env.ask
      ? (id) => {
          const n = findNode(root, id);
          void env.ask?.({
            action: "make-flashcards",
            text: t("mindmap.askNodeCards", { id: object.id, nodeId: id, label: n?.label ?? "" }),
          });
        }
      : null,
    addChild: (id) => {
      setCollapsed((c) => {
        const next = new Set(c);
        next.delete(id);
        return next;
      });
      void env.patch
        .add([{ parentId: id, label: t("mindmap.newNode") }])
        .then(([newId]) => {
          if (newId) {
            setSelected(newId);
            setEditing(newId);
          }
        })
        .catch(() => undefined);
    },
    remove: (id) => {
      if (id === root.id) return;
      setSelected(null);
      void env.patch.remove([id]).catch(() => undefined);
    },
  };

  return (
    <ActionsContext value={actions}>
      <ReactFlow<MindNodeType>
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        forceColorMode={resolvedTheme}
        nodesConnectable={false}
        nodesDraggable={false}
        edgesFocusable={false}
        elementsSelectable
        zoomOnDoubleClick={false}
        minZoom={0.2}
        maxZoom={2}
        attributionPosition="bottom-left"
        onNodeClick={(_e, n) => setSelected(n.id)}
        onPaneClick={() => {
          setSelected(null);
          setEditing(null);
        }}
        onKeyDown={(e) => {
          if (!selected || editing || (e.target as HTMLElement).closest("input")) return;
          if (e.key === "Enter" || e.key === "F2") {
            e.preventDefault();
            setEditing(selected);
          } else if (e.key === "Delete" || e.key === "Backspace") {
            e.preventDefault();
            actions.remove(selected);
          }
        }}
        deleteKeyCode={null}
        className="mm-flow"
        aria-label={t("mindmap.canvas")}
      >
        <Background variant={BackgroundVariant.Dots} gap={20} size={1.2} className="mm-bg" />
        <ZoomControls />
      </ReactFlow>
    </ActionsContext>
  );
}

function ZoomControls() {
  const flow = useReactFlow();
  return (
    <Panel position="bottom-right" className="!m-4">
      <div className="flex flex-col overflow-hidden rounded-lg border bg-background shadow-sm">
        <Button
          variant="ghost"
          size="icon"
          className="size-10 rounded-none max-sm:size-11"
          aria-label={t("mindmap.zoomIn")}
          onClick={() => void flow.zoomIn()}
        >
          <Plus />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="size-10 rounded-none border-t max-sm:size-11"
          aria-label={t("mindmap.zoomOut")}
          onClick={() => void flow.zoomOut()}
        >
          <Minus />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="size-10 rounded-none border-t max-sm:size-11"
          aria-label={t("mindmap.fit")}
          onClick={() => void flow.fitView({ padding: 0.2, duration: 250 })}
        >
          <Maximize />
        </Button>
      </div>
    </Panel>
  );
}

const HIDDEN_HANDLE = "!pointer-events-none !size-px !min-h-0 !min-w-0 !border-0 !bg-transparent";

function MindNode({ id, data, selected }: NodeProps<MindNodeType>) {
  const a = useActions();
  const { node, side, flashing } = data;
  const isRoot = side === "root";
  const editing = a.editing === id;
  const outward = side === "left" ? "left" : "right";

  return (
    <>
      <NodeToolbar isVisible={selected && !editing} position={Position.Bottom} offset={12}>
        <div
          className="flex items-center gap-0.5 rounded-lg border bg-popover p-1 text-popover-foreground shadow-md"
          role="toolbar"
          aria-label={t("mindmap.nodeActions", { label: node.label })}
        >
          {a.expand && (
            <ToolbarButton
              icon={ListPlus}
              label={t("mindmap.expand")}
              onClick={() => a.expand?.(id)}
            />
          )}
          <ToolbarButton icon={Pencil} label={t("mindmap.edit")} onClick={() => a.setEditing(id)} />
          {a.makeCards && (
            <ToolbarButton
              icon={Copy}
              label={t("mindmap.makeCards")}
              onClick={() => a.makeCards?.(id)}
            />
          )}
          <ToolbarButton
            icon={Plus}
            label={t("mindmap.addChild")}
            iconOnly
            onClick={() => a.addChild(id)}
          />
          {!isRoot && (
            <ToolbarButton
              icon={Trash2}
              label={t("common.delete")}
              iconOnly
              onClick={() => a.remove(id)}
            />
          )}
        </div>
      </NodeToolbar>
      <Handle
        id="tl"
        type="target"
        position={Position.Left}
        className={HIDDEN_HANDLE}
        isConnectable={false}
      />
      <Handle
        id="tr"
        type="target"
        position={Position.Right}
        className={HIDDEN_HANDLE}
        isConnectable={false}
      />
      <div
        className={cn(
          "flex h-full w-full items-center justify-center rounded-xl border px-4 text-center text-sm leading-5 font-medium transition-[background-color,box-shadow,border-color] duration-500",
          isRoot
            ? "border-foreground bg-foreground text-[15px] font-semibold text-background"
            : "bg-background text-foreground",
          selected && !isRoot && "border-2 border-foreground ring-4 ring-ring/25",
          selected && isRoot && "ring-4 ring-ring/40",
          flashing && !isRoot && "bg-emerald-50 dark:bg-emerald-950",
        )}
        title={node.note}
        data-testid="mm-node"
        data-flash={flashing || undefined}
      >
        {editing ? (
          <RenameInput
            initial={node.label}
            onDone={(v) => a.rename(id, v)}
            onCancel={() => a.setEditing(null)}
            dark={isRoot}
          />
        ) : (
          <span className="line-clamp-3" onDoubleClick={() => a.setEditing(id)}>
            {node.label}
          </span>
        )}
      </div>
      {isRoot ? (
        <>
          <Handle
            id="l"
            type="source"
            position={Position.Left}
            className={HIDDEN_HANDLE}
            isConnectable={false}
          />
          <Handle
            id="r"
            type="source"
            position={Position.Right}
            className={HIDDEN_HANDLE}
            isConnectable={false}
          />
        </>
      ) : (
        <Handle
          id={outward === "left" ? "l" : "r"}
          type="source"
          position={outward === "left" ? Position.Left : Position.Right}
          className={HIDDEN_HANDLE}
          isConnectable={false}
        />
      )}
      {!isRoot && node.childCount > 0 && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            a.toggle(id);
          }}
          className={cn(
            "nodrag absolute top-1/2 flex h-5 min-w-5 -translate-y-1/2 items-center justify-center rounded-full border bg-background px-1 text-[10px] font-medium text-muted-foreground tabular-nums hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none",
            outward === "right" ? "-right-2.5 translate-x-1/2" : "-left-2.5 -translate-x-1/2",
            "after:absolute after:-inset-3 after:content-['']",
          )}
          aria-label={
            node.collapsed
              ? t("mindmap.expandBranch", { n: node.childCount })
              : t("mindmap.collapseBranch")
          }
          aria-expanded={!node.collapsed}
        >
          {node.collapsed ? `+${node.childCount}` : <Minus className="size-3" />}
        </button>
      )}
    </>
  );
}

function ToolbarButton({
  icon: Icon,
  label,
  onClick,
  iconOnly,
}: {
  icon: typeof Plus;
  label: string;
  onClick: () => void;
  iconOnly?: boolean;
}) {
  return (
    <Button
      variant="ghost"
      size="sm"
      className={cn(
        "h-9 gap-1.5 px-2.5 max-sm:h-11 max-sm:px-3",
        iconOnly && "w-9 px-0 max-sm:w-11 max-sm:px-0",
      )}
      onClick={onClick}
      aria-label={iconOnly ? label : undefined}
      title={iconOnly ? label : undefined}
    >
      <Icon className="size-4" />
      {!iconOnly && <span className="max-sm:sr-only">{label}</span>}
    </Button>
  );
}

function RenameInput({
  initial,
  onDone,
  onCancel,
  dark,
}: {
  initial: string;
  onDone: (v: string) => void;
  onCancel: () => void;
  dark: boolean;
}) {
  const [value, setValue] = useState(initial);
  const done = useRef(false);
  const finish = (commit: boolean) => {
    if (done.current) return;
    done.current = true;
    if (commit) onDone(value);
    else onCancel();
  };
  return (
    <input
      className={cn(
        "nodrag nopan w-full min-w-0 bg-transparent text-center outline-none",
        dark ? "text-background placeholder:text-background/60" : "text-foreground",
      )}
      autoFocus
      value={value}
      maxLength={200}
      aria-label={t("mindmap.rename")}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setValue(e.target.value)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") finish(true);
        if (e.key === "Escape") finish(false);
      }}
      onBlur={() => finish(true)}
    />
  );
}
