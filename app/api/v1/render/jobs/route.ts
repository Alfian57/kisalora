import { getDatabase } from "@/db/client";
import { accountMutation } from "@/lib/auth/api";
import { requireApiAccount } from "@/lib/auth/session";
import { apiListResponse, readJson } from "@/lib/http";
import { renderIdempotencyKey, renderInput } from "@/modules/render/contracts";
import { createRenderJob, listRenderJobs } from "@/modules/render/service";
import { universeId } from "@/modules/universe/schemas";

export function GET(request: Request) {
  return apiListResponse(async () => {
    const account = await requireApiAccount();
    const storyId = new URL(request.url).searchParams.get("storyId");
    return { items: await listRenderJobs(getDatabase(), account.id, universeId.nullable().parse(storyId)), nextCursor: null };
  });
}

export function POST(request: Request) {
  return accountMutation(request, async (ownerId) => createRenderJob(
    getDatabase(), ownerId, renderInput.parse(await readJson(request, 320_000)),
    renderIdempotencyKey.parse(request.headers.get("Idempotency-Key")),
  ), 202);
}
