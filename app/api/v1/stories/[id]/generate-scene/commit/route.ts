import { z } from "zod";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { sceneGenerateCommitInput } from "@/modules/generation/scene-contracts";
import { commitGeneratedScene } from "@/modules/generation/scene-generator";

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return accountMutation(request, async (ownerId) => {
    const storyId = z.uuid().parse((await params).id);
    const input = sceneGenerateCommitInput.extend({ jobId: z.uuid() }).parse(await readJson(request));
    return commitGeneratedScene(ownerId, storyId, input);
  }, 201);
}
