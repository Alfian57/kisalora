import { z } from "zod";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { resolveSmartAuto, smartAutoInput } from "@/modules/ai/smart-auto";

export function POST(
  request: Request,
  context: RouteContext<"/api/v1/universes/[id]/smart-auto">,
) {
  return accountMutation(request, async (ownerId) => {
    const universeId = z.uuid().parse((await context.params).id);
    const body = smartAutoInput.parse(await readJson(request));
    return resolveSmartAuto(ownerId, universeId, body);
  });
}
