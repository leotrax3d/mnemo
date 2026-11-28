import { motion, useReducedMotion } from "framer-motion";
import { t } from "@/i18n";
import type { AgentProgress } from "@/lib/chat-progress";
import { MOTION_DURATION, MOTION_EASE, motionEntrance } from "@/lib/motion";

export function ProgressStatus({ progress }: { progress: AgentProgress }) {
  const reduced = useReducedMotion() ?? true;
  return (
    <motion.p
      {...motionEntrance(reduced)}
      className="flex items-center gap-2 text-[13px] text-muted-foreground"
      role="status"
      data-testid="agent-progress"
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.6}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        className="size-4 shrink-0 overflow-visible"
      >
        <motion.path
          d="M8 7V5.5A2.5 2.5 0 0 1 10.5 3h8A2.5 2.5 0 0 1 21 5.5v10a2.5 2.5 0 0 1-2.5 2.5H16"
          initial={false}
          animate={reduced ? undefined : { x: [0, 1.7, 0], y: [0, -1.2, 0], rotate: [0, 6, 0] }}
          transition={{
            duration: MOTION_DURATION.shuffle,
            ease: MOTION_EASE.shuffle,
            repeat: Infinity,
          }}
        />
        <rect x="3" y="7" width="13" height="14" rx="2.5" />
      </svg>
      <span>{t(progress.label, progress.vars)}</span>
    </motion.p>
  );
}
