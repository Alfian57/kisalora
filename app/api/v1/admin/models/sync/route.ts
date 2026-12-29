import { z } from "zod";
import { getDatabase } from "@/db/client";
import { adminMutation } from "@/lib/auth/api";
import { ApiError } from "@/lib/api-error";
import { enforceDbRateLimit } from "@/lib/rate-limit";
import { recordConfigAudit } from "@/modules/admin/audit-writer";
import { syncProviderModelCatalog } from "@/modules/generation/catalog-sync";

const syncInputSchema = z.strictObject({});
const CATALOG_SYNC_AUDIT_ENTITY_ID = "00000000-0000-4000-8000-00000000ca7a" as const;

export function POST(request: Request) {
  return adminMutation(request, async (adminId) => {
    await enforceDbRateLimit({
      key: `admin:models:sync:${adminId}`,
      max: 10,
      windowSeconds: 60,
    });
    const rawBody = await request.text();
    if (Buffer.byteLength(rawBody, "utf8") > 2048) {
      throw new ApiError(413, "PAYLOAD_TOO_LARGE", "errors.payloadTooLarge");
    }
    if (rawBody.trim().length > 0) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(rawBody);
      } catch {
        throw new ApiError(400, "INVALID_JSON", "errors.invalidJson");
      }
      syncInputSchema.parse(parsed);
    }

    const db = getDatabase();
    const result = await syncProviderModelCatalog(db);
    await db.transaction((tx) =>
      recordConfigAudit(tx, {
        actorUserId: adminId,
        action: "admin.models.catalog_synced",
        entityType: "generation_model_catalog",
        entityId: CATALOG_SYNC_AUDIT_ENTITY_ID,
        summary: `Synced multi-provider model catalog (${result.updatedCount} updated, ${result.driftAlertCount} drift alerts)`,
        extra: {
          syncedCount: result.syncedCount,
          updatedCount: result.updatedCount,
          driftAlertCount: result.driftAlertCount,
          skippedCount: result.skippedCount,
        },
      }),
    );
    return result;
  });
}
