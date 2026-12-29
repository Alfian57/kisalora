import { z } from "zod";
import { ApiError } from "@/lib/api-error";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { idempotencyKey } from "@/modules/generation/contracts";
import {
  bindDesignedVoiceToCharacter,
  designVoiceFromCharacterPersona,
} from "@/modules/voice/service";
import { universeId } from "@/modules/universe/schemas";

const designVoiceInput = z.strictObject({
  action: z.enum(["design", "bind"]).default("design"),
  customVibe: z.string().trim().max(500).optional(),
  sampleText: z.string().trim().max(480).optional(),
  language: z.enum(["en", "id"]).optional(),
  providerVoiceId: z.string().trim().min(1).max(80).optional(),
  sampleAssetId: z.uuid().nullable().optional(),
  vibeNotes: z.string().trim().max(1000).optional(),
  quoteOnly: z.boolean().optional(),
  providerProcessingAccepted: z.literal(true).optional(),
});

export function POST(
  request: Request,
  context: RouteContext<"/api/v1/characters/[id]/design-voice">,
) {
  return accountMutation(request, async (ownerId) => {
    const characterId = universeId.parse((await context.params).id);
    const body = designVoiceInput.parse(await readJson(request));
    if (body.action === "bind") {
      if (!body.providerVoiceId) {
        throw new ApiError(400, "VALIDATION_ERROR", "errors.validation");
      }
      return bindDesignedVoiceToCharacter(ownerId, characterId, {
        providerVoiceId: body.providerVoiceId,
        sampleAssetId: body.sampleAssetId,
        language: body.language,
        vibeNotes: body.vibeNotes,
      });
    }
    const key = body.quoteOnly ? undefined : idempotencyKey.parse(request.headers.get("Idempotency-Key"));
    return designVoiceFromCharacterPersona(ownerId, characterId, body, key);
  }, 202);
}
