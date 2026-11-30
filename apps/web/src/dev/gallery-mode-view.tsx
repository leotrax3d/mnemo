import { PLUGIN_RENDERER_MODULE, type PluginView } from "@mnemo/core";
import * as React from "react";
import { RendererError, RendererSkeleton } from "@/components/renderers/states";
import { runMode, type GalleryMode } from "./gallery-modes";

type Renderer = React.ComponentType<{
  tree: PluginView;
  onAction: (action: string, fields: Record<string, string>) => void;
}>;

let hostRenderer: Promise<Renderer> | undefined;

/** Loads the same host renderer module the server serves at /api/plugins/:name/renderer.mjs. */
function loadRenderer(): Promise<Renderer> {
  hostRenderer ??= (async () => {
    const url = URL.createObjectURL(
      new Blob([PLUGIN_RENDERER_MODULE], { type: "text/javascript" }),
    );
    try {
      const imported = (await import(/* @vite-ignore */ url)) as {
        createRenderer(react: typeof React): Renderer;
      };
      return imported.createRenderer(React);
    } finally {
      URL.revokeObjectURL(url);
    }
  })();
  return hostRenderer;
}

/** One learning mode, interactive in memory. `checked` starts from the mode's graded attempt. */
export function GalleryModeView({ mode, checked }: { mode: GalleryMode; checked: boolean }) {
  const [Renderer, setRenderer] = React.useState<Renderer>();
  const [error, setError] = React.useState<string>();
  const [view, setView] = React.useState(() =>
    checked
      ? runMode(mode, mode.attempt.state, mode.attempt.action, mode.attempt.fields)
      : runMode(mode, null),
  );
  React.useEffect(() => {
    let live = true;
    loadRenderer().then(
      (loaded) => live && setRenderer(() => loaded),
      (e: unknown) => live && setError(String(e)),
    );
    return () => {
      live = false;
    };
  }, []);
  if (error) return <RendererError message={error} onRetry={() => location.reload()} />;
  if (!Renderer) return <RendererSkeleton type="quiz" />;
  return (
    <div className="space-y-3 p-4 text-sm sm:p-6">
      <h3 className="text-base font-medium">{mode.object.title}</h3>
      <Renderer
        tree={view.tree}
        onAction={(action, fields) => setView(runMode(mode, view.state, action, fields))}
      />
    </div>
  );
}
