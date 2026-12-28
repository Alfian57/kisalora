import { randomUUID } from "node:crypto";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import {
  castingFunnelRequestSchema,
  generateCharacterCastingFunnel,
  generateSupportingCastLineup,
} from "@/modules/generation/casting-funnel";
import { universeId } from "@/modules/universe/schemas";

export function POST(
  request: Request,
  context: RouteContext<"/api/v1/universes/[id]/casting-funnel">,
) {
  return accountMutation(request, async (actorId) => {
    const id = universeId.parse((await context.params).id);
    const body = castingFunnelRequestSchema.parse(await readJson(request, 65_536));
    const idempotencyKey = request.headers.get("idempotency-key")?.trim() || randomUUID();

    if (body.mode === "face_funnel") {
      return generateCharacterCastingFunnel(actorId, id, body, idempotencyKey);
    }
    return generateSupportingCastLineup(actorId, id, body, idempotencyKey);
  }, 201);
}
