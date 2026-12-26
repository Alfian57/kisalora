import { z } from "zod";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { applyGeneratedCaptions } from "@/modules/timeline/service";

export function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return accountMutation(request, async (ownerId) => {
    const input = z.strictObject({ jobId: z.uuid(), revision: z.number().int().nonnegative() }).parse(await readJson(request));
    return applyGeneratedCaptions(ownerId, z.uuid().parse((await context.params).id), input.jobId, input.revision);
  });
}
