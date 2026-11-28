import type { LearningObject } from "@mnemo/core";
import { lazy, Suspense } from "react";
import { RendererEnvContext, type RendererEnv } from "./env";
import type { HeaderInfo } from "./object-header";
import { RendererSkeleton } from "./states";

// Each renderer is its own chunk: the mind map (ELK, React Flow) and Markdown/KaTeX load only
// when an object of that type opens.
const DeckView = lazy(() => import("./deck/deck-view").then((m) => ({ default: m.DeckView })));
const VocabView = lazy(() => import("./vocab/vocab-view").then((m) => ({ default: m.VocabView })));
const MindmapView = lazy(() =>
  import("./mindmap/mindmap-view").then((m) => ({ default: m.MindmapView })),
);
const SheetView = lazy(() => import("./sheet/sheet-view").then((m) => ({ default: m.SheetView })));
const QuizView = lazy(() => import("./quiz/quiz-view").then((m) => ({ default: m.QuizView })));
const AnimationView = lazy(() =>
  import("./animation/animation-view").then((m) => ({ default: m.AnimationView })),
);
const OcclusionView = lazy(() =>
  import("./occlusion/occlusion-view").then((m) => ({ default: m.OcclusionView })),
);
const MathView = lazy(() => import("./math/math-view").then((m) => ({ default: m.MathView })));

/** One renderer per object type. Edits go through `env.patch` (item patches). */
export function ObjectView({
  object,
  env,
  header,
}: {
  object: LearningObject;
  env: RendererEnv;
  header: Omit<HeaderInfo, "type" | "title">;
}) {
  const info: HeaderInfo = { type: object.type, title: object.title, ...header };
  return (
    <RendererEnvContext value={env}>
      <Suspense fallback={<RendererSkeleton type={object.type} />}>
        {object.type === "deck" ? (
          <DeckView object={object} header={info} />
        ) : object.type === "vocab" ? (
          <VocabView object={object} header={info} />
        ) : object.type === "mindmap" ? (
          <MindmapView object={object} header={info} />
        ) : object.type === "sheet" ? (
          <SheetView object={object} header={info} />
        ) : object.type === "quiz" ? (
          <QuizView object={object} header={info} />
        ) : object.type === "image_occlusion" ? (
          <OcclusionView object={object} header={info} />
        ) : object.type === "math_generator" ? (
          <MathView object={object} header={info} />
        ) : (
          <AnimationView object={object} header={info} />
        )}
      </Suspense>
    </RendererEnvContext>
  );
}
