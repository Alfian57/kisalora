import { z } from "zod";
import { compositionSchema } from "./composition";

const revision = z.number().int().min(0).max(2_147_483_646);
export const timelineInput = z.strictObject({ revision, composition: compositionSchema });
export const checkpointInput = z.strictObject({
  revision: revision.positive(),
  name: z.string().trim().min(1).max(80).refine((value) => !value.includes("\0") && value.isWellFormed()),
});
export const restoreInput = z.strictObject({ revision: revision.positive() });
export const checkpointInfo = checkpointInput.extend({ id: z.uuid(), createdAt: z.iso.datetime() });
export const timelineInfo = timelineInput.extend({ checkpoints: z.array(checkpointInfo) });

export type Snapshot = z.output<typeof timelineInput>;
export type Checkpoint = z.output<typeof checkpointInfo>;
export type Timeline = z.output<typeof timelineInfo>;
