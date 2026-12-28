import { z } from "zod";
import { clipSchema } from "@/modules/timeline/composition";

export const captionResultSchema = z.object({
  kind: z.literal("auto-caption"), storyId: z.uuid(), revision: z.number().int(),
  provider: z.enum(["mock", "elevenlabs"]), mock: z.boolean(), modelCode: z.string(),
  creditsCharged: z.number(), durationMs: z.number(), range: z.object({ startMs: z.number(), endMs: z.number() }),
  appliedRevision: z.number().int().optional(),
  replaceExisting: z.boolean(), captions: z.array(clipSchema),
});
