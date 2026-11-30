import { OBJECT_TYPES, type LearningObject, type ObjectType } from "@mnemo/core";
import { QueryClientProvider } from "@tanstack/react-query";
import { Moon, Sun } from "lucide-react";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Logo } from "@/components/logo";
import { QualityBadge } from "@/components/quality-badge";
import { ObjectView } from "@/components/renderers/object-view";
import { RendererError, RendererSkeleton } from "@/components/renderers/states";
import type { AgentRequest } from "@/components/renderers/env";
import { ThemeProvider } from "@/components/theme-provider";
import { Toaster } from "@/components/ui/sonner";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useLocalEnv } from "@/hooks/use-local-env";
import { useTheme } from "@/hooks/use-theme";
import { queryClient } from "@/lib/api";
import { objectMeta, typeLabel } from "@/lib/objects";
import { itemCount } from "@mnemo/core";
import { cn } from "@/lib/utils";
import { registerLocalAsset } from "@/lib/assets";
import cellDemo from "./assets/cell-demo.png?url";
import { GALLERY_ASSET, GALLERY_FIXTURES, emptyOf } from "./gallery-fixtures";
import { GalleryModeView } from "./gallery-mode-view";
import { GALLERY_MODES } from "./gallery-modes";

registerLocalAsset(GALLERY_ASSET, cellDemo);

/**
 * Dev-only renderer gallery at /dev/gallery: every renderer in filled / empty / loading / error
 * states, editable in memory. `?type=deck` shows one type, `?state=filled` one state,
 * `?theme=dark|light` forces the theme (for screenshots). `?type=modes` shows only the learning-mode
 * plugins, which render through the host plugin renderer in their initial and checked states.
 */
export default function GalleryApp() {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <TooltipProvider delayDuration={300}>
          <Gallery />
          <Toaster />
        </TooltipProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}

const STATES = ["filled", "empty", "loading", "error"] as const;
type State = (typeof STATES)[number];

function Gallery() {
  const params = new URLSearchParams(location.search);
  const only = params.get("type") as ObjectType | null;
  const onlyState = params.get("state") as State | null;
  const { resolvedTheme, setTheme } = useTheme();
  const forced = params.get("theme");
  useEffect(() => {
    if (forced === "dark" || forced === "light") setTheme(forced);
  }, [forced, setTheme]);

  const types = OBJECT_TYPES.filter((ty) => !only || ty === only);
  const showModes = !only || (only as string) === "modes";
  const states = STATES.filter((s) => !onlyState || s === onlyState);

  return (
    <div className="min-h-full bg-background">
      <header className="sticky top-0 z-40 flex h-14 items-center gap-3 border-b bg-background/95 px-5 backdrop-blur sm:px-8">
        <Logo />
        <span className="text-[13px] text-muted-foreground">Renderer gallery</span>
        <nav className="ml-auto hidden gap-1 lg:flex" aria-label="Renderers">
          {OBJECT_TYPES.map((ty) => (
            <a
              key={ty}
              href={`#${ty}`}
              className="rounded-md px-2 py-1 text-[13px] text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              {typeLabel(ty)}
            </a>
          ))}
        </nav>
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          value={resolvedTheme}
          onValueChange={(v) => v && setTheme(v as "light" | "dark")}
          aria-label="Theme"
          className="ml-auto lg:ml-2"
        >
          <ToggleGroupItem value="light" aria-label="Light">
            <Sun />
          </ToggleGroupItem>
          <ToggleGroupItem value="dark" aria-label="Dark">
            <Moon />
          </ToggleGroupItem>
        </ToggleGroup>
      </header>
      <main className="space-y-16 px-5 py-10 sm:px-8">
        {types.map((type) => (
          <section
            key={type}
            id={type}
            className="scroll-mt-20 space-y-6"
            data-testid={`gallery-${type}`}
          >
            <h2 className="text-lg">{typeLabel(type)}</h2>
            <div className={cn("grid gap-6", states.length > 1 && "xl:grid-cols-2")}>
              {states.map((state) => (
                <Frame
                  key={state}
                  label={state}
                  wide={state === "filled"}
                  tall={type === "mindmap"}
                  testId={`${type}-${state}`}
                >
                  <StateView type={type} state={state} />
                </Frame>
              ))}
            </div>
          </section>
        ))}
        {showModes &&
          GALLERY_MODES.map((mode) => (
            <section
              key={mode.slug}
              id={mode.slug}
              className="scroll-mt-20 space-y-6"
              data-testid={`gallery-${mode.slug}`}
            >
              <h2 className="text-lg">{mode.label}</h2>
              <div className="grid gap-6 xl:grid-cols-2">
                {(["initial", "checked"] as const).map((state) => (
                  <Frame
                    key={state}
                    label={state}
                    wide={false}
                    tall={false}
                    testId={`${mode.slug}-${state}`}
                  >
                    <GalleryModeView mode={mode} checked={state === "checked"} />
                  </Frame>
                ))}
              </div>
            </section>
          ))}
      </main>
    </div>
  );
}

function Frame({
  label,
  children,
  wide,
  tall,
  testId,
}: {
  label: string;
  children: ReactNode;
  wide: boolean;
  tall: boolean;
  testId: string;
}) {
  return (
    <figure className={cn("min-w-0 space-y-2", wide && "xl:col-span-2")} data-testid={testId}>
      <figcaption className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
        {label}
      </figcaption>
      <div
        className={cn(
          "relative overflow-hidden rounded-xl border bg-background",
          tall ? "h-[620px]" : wide ? "min-h-64" : "max-h-[560px] min-h-64 overflow-y-auto",
        )}
      >
        {children}
      </div>
    </figure>
  );
}

function StateView({ type, state }: { type: ObjectType; state: State }) {
  const fixture = GALLERY_FIXTURES[type];
  if (state === "loading") return <RendererSkeleton type={type} />;
  if (state === "error")
    return (
      <RendererError
        message="Can't read objects/g-deck.json: cards[2].front: empty"
        onRetry={() => toast("Retry")}
      />
    );
  return <LiveObject initial={state === "empty" ? emptyOf(fixture) : fixture} />;
}

function LiveObject({ initial }: { initial: LearningObject }) {
  const onAsk = useCallback((req: AgentRequest) => {
    toast(`Agent request: ${req.action ?? "message"}`, {
      description: [req.text, req.args && JSON.stringify(req.args)].filter(Boolean).join(" "),
    });
  }, []);
  const { object, env } = useLocalEnv(initial, { onAsk });
  const [quality] = useState(() => (initial.type === "quiz" ? 82 : 100));
  return (
    <ObjectView
      object={object}
      env={env}
      header={{
        meta: objectMeta(object.type, itemCount(object)),
        badge: <QualityBadge score={quality} />,
      }}
    />
  );
}
