import { z } from "zod";
import { getDatabase } from "@/db/client";
import { requireApiAccount } from "@/lib/auth/session";
import { apiResponse } from "@/lib/http";
import { getGenerationWorkspaceStatus } from "@/modules/generation/service";

const querySchema = z.object({
  universeId: z.uuid(),
});

export function GET(request: Request) {
  return apiResponse(async () => {
    const account = await requireApiAccount();
    const { universeId } = querySchema.parse(Object.fromEntries(new URL(request.url).searchParams));
    return getGenerationWorkspaceStatus(getDatabase(), account.id, universeId);
  });
}
