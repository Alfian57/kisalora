import { randomUUID } from "node:crypto";
import { z } from "zod";
import { getDatabase } from "@/db/client";
import { accountMutation } from "@/lib/auth/api";
import { requireApiAccount } from "@/lib/auth/session";
import { apiResponse, readJson } from "@/lib/http";
import {
  createUniverseExportJobInput,
  enqueueExportJob,
  listExportJobs,
  previewPortableExport,
} from "@/modules/export/jobs";
import { idempotencyKey } from "@/modules/generation/contracts";

export function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return apiResponse(async () => {
    const { id: ownerId } = await requireApiAccount();
    const universeId = z.uuid().parse((await params).id);
    if (new URL(request.url).searchParams.get("preview") === "portable_pack") {
      return previewPortableExport(getDatabase(), ownerId, universeId);
    }
    const items = await listExportJobs(getDatabase(), ownerId, universeId);
    return { items };
  });
}

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return accountMutation(
    request,
    async (ownerId) => {
      const universeId = z.uuid().parse((await params).id);
      const input = createUniverseExportJobInput.parse(await readJson(request));
      const rawKey = request.headers.get("idempotency-key")?.trim() || `export-${universeId}-${randomUUID()}`;
      const key = idempotencyKey.parse(rawKey);
      return enqueueExportJob(getDatabase(), ownerId, {
        kind: input.kind,
        universeId,
        assetIds: input.assetIds,
        partialKey: input.partialKey,
        idempotencyKey: key,
      });
    },
    202,
  );
}
