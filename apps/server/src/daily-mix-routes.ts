import {
  DEFAULT_SECONDS_PER_REVIEW,
  IdSchema,
  planDailyMix,
  type DailyMixResponse,
  type DailyMixRouteStep,
} from "@mnemo/core";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "./context.js";
import { parse } from "./http.js";
import { pluginDueReviews } from "./plugin-learning.js";
import { localDay } from "./reviews.js";

const Params = z.strictObject({ id: IdSchema });
const Query = z.strictObject({
  durationSeconds: z
    .string()
    .regex(/^\d+$/)
    .pipe(z.coerce.number<string>().int().min(1).max(3600))
    .optional(),
});

export function registerDailyMixRoutes(api: FastifyInstance, ctx: AppContext): void {
  api.get("/subjects/:id/daily-mix", (req): DailyMixResponse => {
    const { id } = parse(Params, req.params);
    const { durationSeconds } = parse(Query, req.query);
    // Consider every due item so an overdue unplanned item cannot crowd out an exam item.
    const queue = ctx.reviews.due(id, { limit: Number.MAX_SAFE_INTEGER, newLimit: 0 });
    const studyPlan = ctx.study.getPlan(id);
    const plannedObjects = new Set(studyPlan?.objectIds);
    const modes = new Map(ctx.store.listObjects(id).map((object) => [object.id, object.type]));
    const expectedSeconds = Math.ceil(
      ctx.reviews.secondsPerReview(id) ?? DEFAULT_SECONDS_PER_REVIEW,
    );
    const reviews = queue.items
      .filter(({ isNew }) => !isNew)
      .map(({ objectId, itemId, direction, due }) => {
        const mode = modes.get(objectId);
        if (!mode) throw new Error("Due review is missing its learning object");
        return {
          id: `${objectId}:${itemId}:${direction}`,
          objectId,
          itemId,
          direction,
          due,
          mode,
          expectedSeconds,
          ...(studyPlan && (plannedObjects.size === 0 || plannedObjects.has(objectId))
            ? { examDate: studyPlan.examDate }
            : {}),
        };
      });

    // Due plugin review items join as steps whose mode is the plugin name. Plugin objects are
    // not study-plan objects, so they carry an exam date only for a plan without an object list.
    const pluginReviews = pluginDueReviews(ctx, id, ctx.now()).map(
      ({ plugin, objectId, itemId, due }) => ({
        id: `plugin:${plugin}:${objectId}:${itemId}`,
        objectId,
        itemId,
        plugin,
        due,
        mode: plugin,
        expectedSeconds,
        ...(studyPlan && plannedObjects.size === 0 ? { examDate: studyPlan.examDate } : {}),
      }),
    );

    const plan = planDailyMix({
      today: localDay(ctx.now()),
      ...(durationSeconds === undefined ? {} : { budgetSeconds: durationSeconds }),
      due: [...reviews, ...pluginReviews],
      weak: [],
    });
    const byId = new Map<string, { objectId: string; itemId: string } & Partial<DailyMixRouteStep>>(
      [...reviews, ...pluginReviews].map((review) => [review.id, review]),
    );
    return {
      ...plan,
      steps: plan.steps.map((step): DailyMixRouteStep => {
        const review = byId.get(step.id);
        if (!review) throw new Error("Daily mix step is missing its review");
        const { objectId, itemId, direction, plugin } = review;
        return {
          ...step,
          objectId,
          itemId,
          ...(direction ? { direction } : {}),
          ...(plugin ? { plugin } : {}),
        };
      }),
    };
  });
}
