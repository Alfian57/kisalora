import { z } from "zod";

const detail = z.string().trim().max(300).default("");
export const detailFields = ["medium", "palette", "camera", "mood", "lighting", "aspectRatio", "constraints", "chronology"] as const;
const recordValues = z.strictObject({
  title: z.string().trim().min(1).max(120),
  description: z.string().trim().max(2000).default(""),
  referenceId: z.uuid().nullable().default(null),
  medium: detail, palette: detail, camera: detail, mood: detail, lighting: detail,
  aspectRatio: detail, constraints: detail, chronology: detail,
});
export const recordInput = recordValues.extend({ kind: z.enum(["style", "prop", "lore"]) });
export const recordCommand = z.discriminatedUnion("action", [
  recordValues.extend({ action: z.literal("version") }),
  z.strictObject({ action: z.literal("approve"), versionId: z.uuid() }),
  z.strictObject({ action: z.literal("archive") }),
  z.strictObject({ action: z.literal("restore") }),
]);
