import { z } from "zod";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { autoCaptionInputSchema, quoteAutoCaption } from "@/modules/generation/auto-caption-service";

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return accountMutation(request, async (ownerId) => {
    const storyId = z.uuid().parse((await params).id);
    const input = autoCaptionInputSchema.parse(await readJson(request, 32_768));
    return quoteAutoCaption(ownerId, storyId, input);
  });
}
