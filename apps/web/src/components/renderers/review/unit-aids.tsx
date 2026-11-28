import { ConfusedWith, ExplainButton } from "@/components/study/learning-aids";
import { useUiStore } from "@/stores/ui";
import { plain } from "./review-helpers";
import type { QueueUnit } from "./review-source";

/** After reveal: "often confused with …" and Feynman mode for this card's topic. */
export function UnitAids({ unit }: { unit: QueueUnit }) {
  const active = useUiStore((s) => s.activeWorkspaceId);
  const wsId = unit.workspaceId ?? active;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <ConfusedWith wsId={wsId} item={{ objectId: unit.objectId, itemId: unit.itemId }} />
      <ExplainButton
        wsId={wsId}
        topic={plain(unit.face.prompt).slice(0, 200)}
        className="ml-auto"
      />
    </div>
  );
}
