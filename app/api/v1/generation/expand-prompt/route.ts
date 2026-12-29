import { z } from "zod";
import { getDatabase } from "@/db/client";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { enforceDbRateLimit } from "@/lib/rate-limit";
import { expandPromptWithModelSkill } from "@/modules/ai/model-prompt-skills";
import { modelRegistryByCode } from "@/modules/generation/model-registry";

const expandPromptInput = z.strictObject({
  modelCode: z.string().trim().min(1).max(40).refine((c) => modelRegistryByCode.has(c)),
  kind: z.enum(["image", "video"]),
  brief: z.string().trim().min(3).max(1200),
  locale: z.enum(["en", "id"]).optional(),
  spatialAnchor: z.string().trim().max(240).optional(),
  motivatedLightSource: z.string().trim().max(240).optional(),
  blocking: z.string().trim().max(400).optional(),
  contactShotLead: z.boolean().optional(),
  flashbackCue: z.enum(["none", "background_strip", "charcoal_shift", "monochrome_memory"]).optional(),
  microBeats: z.strictObject({
    contact: z.string().trim().max(200).optional(),
    draw: z.string().trim().max(200).optional(),
    release: z.string().trim().max(200).optional(),
  }).optional(),
});

export function POST(request: Request) {
  return accountMutation(request, async (userId) => {
    await enforceDbRateLimit({
      key: `expand-prompt:${userId}`,
      max: 20,
      windowSeconds: 60,
    });
    const body = expandPromptInput.parse(await readJson(request));
    return expandPromptWithModelSkill({
      ...body,
      userId,
      db: getDatabase(),
    });
  });
}
