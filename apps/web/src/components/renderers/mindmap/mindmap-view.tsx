import "@xyflow/react/dist/base.css";
import {
  paletteVariable,
  resolveEdgeStyle,
  resolveNodeStyle,
  resolveObjectStyle,
  type MapLayout,
  type Mindmap,
  type PaletteHue,
  type ResolvedNodeStyle,
} from "@mnemo/core";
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
  type Node,
  type NodeProps,
} from "@xyflow/react";
import { Copy, ListPlus, Maximize, Minus, Pencil, Plus, Trash2 } from "lucide-react";
import { createContext, useContext, useEffect, useId, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { useTheme } from "@/hooks/use-theme";
import { t } from "@/i18n";
import { addedIds, findNode, nodeIds, visibleTree, type FlatNode } from "@/lib/mindmap";
import { cn } from "@/lib/utils";
import { useRendererEnv } from "../env";
import { ObjectHeader, type HeaderInfo } from "../object-header";
import { layoutMindmap, type Placed } from "./layout";
import { MINDMAP_ICONS } from "./icons";
import { MapStyles, NodeStyles } from "./style-menu";
import { MindmapEdge, MindmapMarkers, MindmapSurface, type MindmapEdgeType } from "./visuals";

interface MindData extends Record<string, unknown> {
  node: FlatNode;
  outward: Position;
  appearance: ResolvedNodeStyle;
  width: number;
  height: number;
  flashing: boolean;
}
type MindNodeType = Node<MindData, "mind">;

/** Actions for node components (avoids rebuilding nodes for every callback change). */
interface MapActions {
  editing: string | null;
  setEditing: (id: string | null) => void;
  rename: (id: string, label: string) => void;
  toggle: (id: string) => void;
  saveStyle: (id: string, fields: Record<string, unknown>) => void;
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
const edgeTypes = { mindmap: MindmapEdge };
const HANDLE_POSITIONS = [Position.Left, Position.Right, Position.Top, Position.Bottom];
const OPPOSITE = {
  [Position.Left]: Position.Right,
  [Position.Right]: Position.Left,
  [Position.Top]: Position.Bottom,
  [Position.Bottom]: Position.Top,
} as const;

function outbound(from: Placed, to: Placed, layout: MapLayout): Position {
  if (layout === "tree-down") return Position.Bottom;
  if (layout === "tree-right") return Position.Right;
  const dx = to.x + to.width / 2 - from.x - from.width / 2;
  const dy = to.y + to.height / 2 - from.y - from.height / 2;
  if (layout === "organic" && Math.abs(dy) > Math.abs(dx))
    return dy < 0 ? Position.Top : Position.Bottom;
  return dx < 0 ? Position.Left : Position.Right;
}

/** Mind map: ELK auto layout, collapse/expand, inline rename and a floating node toolbar. */
export function MindmapView({ object, header }: { object: Mindmap; header: HeaderInfo }) {
  const env = useRendererEnv();
  return (
    <div className="flex h-full min-h-[520px] flex-col" data-testid="mindmap">
      <ObjectHeader
        info={header}
        className="px-5 py-5 sm:px-8"
        actions={
          <>
            <MapStyles
              style={object.style}
              save={(style) => void env.patchObject({ style }).catch(() => undefined)}
            />
            {env.ask && object.root.children.length > 0 && (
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
            )}
          </>
        }
      />
      <div className="relative min-h-[420px] flex-1 border-t">
        <div className="absolute inset-0">
          <ReactFlowProvider>
            <MapCanvas object={object} workspaceHue={header.workspaceHue} />
          </ReactFlowProvider>
        </div>
      </div>
    </div>
  );
}

function MapCanvas({ object, workspaceHue }: { object: Mindmap; workspaceHue?: PaletteHue }) {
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
  const markerPrefix = `map-${useId().replace(/[^A-Za-z0-9_-]/g, "")}`;
  const appearance = useMemo(() => resolveObjectStyle(object.style), [object.style]);
  const baseHue = object.color ?? workspaceHue;
  const lastLayout = useRef(appearance.layout);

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

  const tree = useMemo(() => visibleTree(root, collapsed, baseHue), [root, collapsed, baseHue]);
  const shape = JSON.stringify([
    appearance.node.shape,
    appearance.node.icon,
    tree.nodes.map((node) => [
      node.id,
      node.label,
      node.parentId,
      node.style?.shape,
      node.style?.icon,
    ]),
  ]);

  useEffect(() => {
    let cancelled = false;
    layoutMindmap(root, tree.nodes, tree.edges, appearance.layout, appearance.node).then(
      (p) => {
        if (cancelled) return;
        if (lastLayout.current !== appearance.layout) fitted.current = false;
        lastLayout.current = appearance.layout;
        setPlaced(p);
      },
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
    // Re-layout only when the visible structure or labels change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shape, appearance.layout]);

  useEffect(() => {
    if (placed && !fitted.current) {
      fitted.current = true;
      requestAnimationFrame(() => void flow.fitView({ padding: 0.2, maxZoom: 1.1 }));
    }
  }, [placed, flow]);

  const flat = new Map(tree.nodes.map((node) => [node.id, node]));
  const placement = new Map((placed ?? []).map((node) => [node.id, node]));
  const incoming = new Map<string, Position>();
  const outgoing = new Map<string, Position>();
  const markerHues = new Set<PaletteHue>();
  const edges: MindmapEdgeType[] = tree.edges.flatMap((edge) => {
    const from = placement.get(edge.source);
    const to = placement.get(edge.target);
    const node = flat.get(edge.target);
    if (!from || !to || !node) return [];
    const direction = outbound(from, to, appearance.layout);
    const connector = resolveEdgeStyle(node.edgeStyle, appearance.edge);
    if (connector.ends !== "none") markerHues.add(node.hue);
    incoming.set(edge.target, direction);
    if (!outgoing.has(edge.source)) outgoing.set(edge.source, direction);
    return [
      {
        ...edge,
        type: "mindmap",
        sourceHandle: `s-${direction}`,
        targetHandle: `t-${OPPOSITE[direction]}`,
        selectable: false,
        focusable: false,
        data: {
          hue: node.hue,
          appearance: connector,
          rough: appearance.stroke === "rough",
          markerPrefix,
        },
      },
    ];
  });
  const nodes: MindNodeType[] = (placed ?? []).flatMap((place) => {
    const node = flat.get(place.id);
    if (!node) return [];
    return [
      {
        id: place.id,
        type: "mind",
        position: { x: place.x, y: place.y },
        width: place.width,
        height: place.height,
        selected: place.id === selected,
        draggable: false,
        data: {
          node,
          outward: outgoing.get(place.id) ?? incoming.get(place.id) ?? Position.Right,
          appearance: resolveNodeStyle(node.style, appearance.node),
          flashing: flash.has(place.id),
          width: place.width,
          height: place.height,
        },
      },
    ];
  });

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
    saveStyle: (id, fields) => void env.patch.update([{ ...fields, id }]).catch(() => undefined),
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
      <MindmapMarkers prefix={markerPrefix} hues={markerHues} />
      <ReactFlow<MindNodeType, MindmapEdgeType>
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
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
        <Background
          variant={appearance.canvas === "grid" ? BackgroundVariant.Lines : BackgroundVariant.Dots}
          gap={20}
          size={1.2}
          color="var(--mm-dot)"
          className="mm-bg"
        />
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
  const { node, outward, flashing, appearance, width, height } = data;
  const isRoot = node.parentId === null;
  const editing = a.editing === id;
  const Icon = appearance.icon ? MINDMAP_ICONS[appearance.icon] : undefined;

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
          <NodeStyles node={node} save={(patch) => a.saveStyle(id, { ...patch })} />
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
      {HANDLE_POSITIONS.map((position) => (
        <Handle
          key={`target-${position}`}
          id={`t-${position}`}
          type="target"
          position={position}
          className={HIDDEN_HANDLE}
          isConnectable={false}
        />
      ))}
      {HANDLE_POSITIONS.map((position) => (
        <Handle
          key={`source-${position}`}
          id={`s-${position}`}
          type="source"
          position={position}
          className={HIDDEN_HANDLE}
          isConnectable={false}
        />
      ))}
      <div
        className={cn(
          "relative flex h-full w-full items-center justify-center gap-1.5 text-center text-sm leading-5 font-medium",
          appearance.shape === "diamond"
            ? "px-[23%]"
            : appearance.shape === "circle"
              ? "px-[15%]"
              : "px-4",
          appearance.emphasis === "highlight" && "scale-[1.03]",
          isRoot && "text-[15px] font-semibold",
        )}
        style={{ color: paletteVariable(node.hue, "text") }}
        title={node.note}
        data-testid="mm-node"
        data-hue={node.hue}
        data-shape={appearance.shape}
        data-flash={flashing || undefined}
      >
        <MindmapSurface
          appearance={appearance}
          width={width}
          height={height}
          root={isRoot}
          hue={node.hue}
          selected={selected ?? false}
          flashing={flashing}
        />
        {Icon && <Icon aria-hidden className="relative size-3.5 shrink-0" />}
        {editing ? (
          <RenameInput
            initial={node.label}
            onDone={(v) => a.rename(id, v)}
            onCancel={() => a.setEditing(null)}
          />
        ) : (
          <span className="relative line-clamp-3" onDoubleClick={() => a.setEditing(id)}>
            {node.label}
          </span>
        )}
      </div>
      {!isRoot && node.childCount > 0 && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            a.toggle(id);
          }}
          className={cn(
            "nodrag absolute flex h-5 min-w-5 items-center justify-center rounded-full border bg-background px-1 text-[10px] font-medium text-muted-foreground tabular-nums hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none",
            outward === Position.Right && "top-1/2 -right-2.5 -translate-y-1/2",
            outward === Position.Left && "top-1/2 -left-2.5 -translate-y-1/2",
            outward === Position.Top && "-top-2.5 left-1/2 -translate-x-1/2",
            outward === Position.Bottom && "-bottom-2.5 left-1/2 -translate-x-1/2",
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
}: {
  initial: string;
  onDone: (v: string) => void;
  onCancel: () => void;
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
      className="nodrag nopan relative w-full min-w-0 bg-transparent text-center text-current outline-none"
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
