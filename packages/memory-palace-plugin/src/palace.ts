import { z } from "zod";

const id = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/);
const name = z.string().trim().min(1).max(100);
const answer = z.string().trim().min(1).max(300);
const maxStops = 25;
const locus = z.strictObject({ id, name, order: z.number().int().min(0).max(999) });
const room = z.strictObject({ id, name, loci: z.array(locus).min(1).max(maxStops) });
const placement = z.strictObject({
  lociId: id,
  itemId: id,
  answer,
  accepted: z.array(answer).max(5).default([]),
  image: z.string().trim().min(1).max(500),
});
const shape = {
  rooms: z.array(room).min(1).max(maxStops),
  placements: z.array(placement).max(maxStops),
};
export type MemoryPalace = z.output<z.ZodObject<typeof shape>>;
export type Placement = z.output<typeof placement>;

function normalize(text: string): string {
  return text.normalize("NFC").toLowerCase().trim().replace(/\s+/gu, " ");
}

function validatePalace(data: MemoryPalace, ctx: z.RefinementCtx): void {
  const rooms = new Set<string>();
  const loci = new Set<string>();
  const occupied = new Set<string>();
  const items = new Set<string>();
  const issue = (path: (string | number)[], message: string) =>
    ctx.addIssue({ code: "custom", path, message });

  data.rooms.forEach(({ id, loci: stops }, roomIndex) => {
    if (rooms.has(id)) issue(["rooms", roomIndex, "id"], "Use a unique room ID");
    rooms.add(id);
    const orders = new Set<number>();
    stops.forEach(({ id, order }, locusIndex) => {
      const path = ["rooms", roomIndex, "loci", locusIndex];
      if (loci.has(id)) issue([...path, "id"], "Use a unique locus ID across rooms");
      if (orders.has(order)) issue([...path, "order"], "Use a distinct order within the room");
      loci.add(id);
      orders.add(order);
    });
  });
  if (data.rooms.reduce((total, { loci }) => total + loci.length, 0) > maxStops)
    issue(["rooms"], "Use at most 25 loci in total");

  data.placements.forEach(({ lociId, itemId }, index) => {
    if (!loci.has(lociId))
      issue(["placements", index, "lociId"], "Use the ID of an existing locus");
    if (occupied.has(lociId))
      issue(["placements", index, "lociId"], "Place at most one item per locus");
    if (items.has(itemId))
      issue(["placements", index, "itemId"], "Use a distinct item ID for each placement");
    occupied.add(lociId);
    items.add(itemId);
  });
}

const title = z.string().trim().min(1).max(200);
export const palaceSchema = z.strictObject(shape).superRefine(validatePalace);
export const saveInput = z.strictObject({ title, ...shape }).superRefine(validatePalace);
export const updateInput = z
  .strictObject({ id: z.uuid(), title, ...shape })
  .superRefine(validatePalace);

export function walkPalace({ rooms, placements }: MemoryPalace) {
  const byLocus = new Map(placements.map((entry) => [entry.lociId, entry]));
  return rooms.flatMap((room) =>
    [...room.loci]
      .sort((a, b) => a.order - b.order)
      .flatMap((locus) => {
        const placement = byLocus.get(locus.id);
        return placement ? [{ room: room.name, locus: locus.name, placement }] : [];
      }),
  );
}

export function gradeRecall(placement: Placement, submitted: string): boolean {
  const given = normalize(submitted);
  return [placement.answer, ...placement.accepted].some(
    (candidate) => normalize(candidate) === given,
  );
}

export function lintPalace(data: MemoryPalace): string[] {
  const findings: string[] = [];
  for (const { locus, placement } of walkPalace(data)) {
    const answers = [placement.answer, ...placement.accepted].map(normalize);
    if (new Set(answers).size !== answers.length)
      findings.push(`Remove repeated answer variants for ${locus}.`);
    if (answers.includes(normalize(locus)))
      findings.push(`Choose a locus name that does not reveal the answer for ${locus}.`);
  }
  return findings.slice(0, 5);
}
