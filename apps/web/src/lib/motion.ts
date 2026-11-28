import type { cubicBezier } from "framer-motion";

/** Durations in seconds, shared by Framer Motion surfaces. */
export const MOTION_DURATION = {
  control: 0.15,
  panel: 0.25,
  fly: 0.3,
  fade: 0.12,
  shimmer: 1.35,
  shuffle: 2.6,
} as const;

export const MOTION_EASE = {
  settle: [0.16, 1, 0.3, 1],
  shuffle: [0.45, 0, 0.55, 1],
} as const satisfies Record<string, Parameters<typeof cubicBezier>>;

export const MAX_ANIMATED_ITEMS = 30;

/** Live rows move in briefly. Reduced motion animates only opacity. */
export function motionEntrance(reduced: boolean) {
  return reduced
    ? {
        initial: { opacity: 0 },
        animate: { opacity: 1 },
        transition: { duration: MOTION_DURATION.fade },
      }
    : {
        initial: { opacity: 0, y: 4, scale: 0.98 },
        animate: { opacity: 1, y: 0, scale: 1 },
        transition: { duration: MOTION_DURATION.panel, ease: MOTION_EASE.settle },
      };
}
