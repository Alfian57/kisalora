import { randomUUID } from "node:crypto";
import { getDatabase } from "@/db/client";
import { accountMutation } from "@/lib/auth/api";
import { requireApiAccount } from "@/lib/auth/session";
import { apiResponse, readJson } from "@/lib/http";
import {
  createProjectPassCheckout,
  listActiveProjectPasses,
  purchaseProjectPassInput,
} from "@/modules/billing/project-pass";
import { idempotencyKey } from "@/modules/generation/contracts";

export function GET() {
  return apiResponse(async () => {
    const { id } = await requireApiAccount();
    const items = await listActiveProjectPasses(getDatabase(), id);
    return { items };
  });
}

export function POST(request: Request) {
  return accountMutation(
    request,
    async (ownerId) => {
      const input = purchaseProjectPassInput.parse(await readJson(request));
      const rawKey = request.headers.get("idempotency-key")?.trim() || `pass-${input.universeId}-${randomUUID()}`;
      const key = idempotencyKey.parse(rawKey);
      return createProjectPassCheckout(getDatabase(), ownerId, input, key);
    },
    201,
  );
}
