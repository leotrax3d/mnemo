import { ArrowLeft } from "lucide-react";
import { ReviewScreen } from "@/components/review/review-screen";
import { Canvas } from "@/components/shell/canvas";
import { StatsPage } from "@/components/stats/stats-page";
import { Button } from "@/components/ui/button";
import { t } from "@/i18n";
import { useUiStore } from "@/stores/ui";

/** Desktop/tablet right panel: the object canvas, or the Review / Stats view. */
export function MainPanel() {
  const view = useUiStore((s) => s.mainView);
  const run = useUiStore((s) => s.reviewRun);
  const setView = useUiStore((s) => s.setMainView);
  if (view === "canvas") return <Canvas />;
  // A running session fills the panel (its own top bar has the close button).
  if (view === "review" && run) {
    return (
      <div className="h-full overflow-y-auto bg-background">
        <ReviewScreen />
      </div>
    );
  }
  return (
    <section
      className="flex h-full min-w-0 flex-col bg-background"
      aria-label={view === "review" ? t("review.title") : t("stats.title")}
    >
      <div className="flex h-14 shrink-0 items-center gap-2 border-b px-3 sm:px-6">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t("common.back")}
          onClick={() => setView("canvas")}
        >
          <ArrowLeft />
        </Button>
        <h1 className="text-sm font-semibold">
          {view === "review" ? t("review.title") : t("stats.title")}
        </h1>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-6 sm:px-8">
        {view === "review" ? <ReviewScreen /> : <StatsPage className="mx-auto max-w-xl" />}
      </div>
    </section>
  );
}
