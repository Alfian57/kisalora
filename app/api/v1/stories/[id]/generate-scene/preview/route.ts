import { z } from "zod";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { sceneGeneratePreviewInput } from "@/modules/generation/scene-contracts";
import { previewGeneratedScene } from "@/modules/generation/scene-generator";

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return accountMutation(request, async (ownerId) => {
    const storyId = z.uuid().parse((await params).id);
    const input = sceneGeneratePreviewInput.parse(await readJson(request));
    return previewGeneratedScene(ownerId, storyId, input);
  });
}
