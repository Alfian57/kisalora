import { z } from "zod";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { sceneGeneratePreviewInput } from "@/modules/generation/scene-contracts";
import { quoteGeneratedScene } from "@/modules/generation/scene-generator";

export function POST(request: Request, context: RouteContext<"/api/v1/stories/[id]/generate-scene/quote">) {
  return accountMutation(request, async (ownerId) => quoteGeneratedScene(
    ownerId, z.uuid().parse((await context.params).id), sceneGeneratePreviewInput.parse(await readJson(request)),
  ));
}
