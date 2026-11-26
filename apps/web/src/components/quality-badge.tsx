import { CircleAlert, CircleCheck, TriangleAlert, type LucideIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { t, type MessageKey } from "@/i18n";
import { qualityLevel, type QualityLevel } from "@/lib/quality";
import { cn } from "@/lib/utils";

const LEVELS: Record<QualityLevel, { icon: LucideIcon; label: MessageKey; className: string }> = {
  good: {
    icon: CircleCheck,
    label: "quality.good",
    className: "text-emerald-600 dark:text-emerald-400",
  },
  fair: { icon: CircleAlert, label: "quality.fair", className: "text-muted-foreground" },
  poor: { icon: TriangleAlert, label: "quality.poor", className: "text-red-600 dark:text-red-400" },
};

/**
 * Small content-quality badge for an object card or header. `score` is the lint score the
 * server returns in object summaries (0-100); the tooltip explains what it measures.
 */
export function QualityBadge({ score, className }: { score: number; className?: string }) {
  const level = LEVELS[qualityLevel(score)];
  const Icon = level.icon;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Badge
          variant="outline"
          className={cn("tabular-nums", level.className, className)}
          aria-label={t("quality.aria", { score, level: t(level.label) })}
        >
          <Icon aria-hidden />
          {score}
        </Badge>
      </TooltipTrigger>
      <TooltipContent>{t("quality.tooltip")}</TooltipContent>
    </Tooltip>
  );
}
