import { getDatabase } from "@/db/client";
import { accountMutation } from "@/lib/auth/api";
import { requireApiAccount } from "@/lib/auth/session";
import { apiListResponse, readJson } from "@/lib/http";
import { idempotencyKey, jobInput, pageInput } from "@/modules/generation/contracts";
import { listJobs, submitJob } from "@/modules/generation/service";

export function GET(request: Request) {
  return apiListResponse(async () => {
    const account = await requireApiAccount();
    return listJobs(getDatabase(), account.id, pageInput.parse(Object.fromEntries(new URL(request.url).searchParams)));
  });
}

export function POST(request: Request) {
  return accountMutation(request, async (ownerId) => submitJob(
    getDatabase(), ownerId, jobInput.parse(await readJson(request)),
    idempotencyKey.parse(request.headers.get("Idempotency-Key")),
  ), 202);
}
