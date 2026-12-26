import { randomUUID } from "node:crypto";
import { getDatabase } from "@/db/client";
import { auditLogs } from "@/db/schema";
import { adminMutation } from "@/lib/auth/api";
import { ApiError } from "@/lib/api-error";
import { getPaymentProviderMode, paymentAvailable } from "@/lib/config";
import { enforceDbRateLimit } from "@/lib/rate-limit";
import { reconcileDodoBilling } from "@/modules/billing/reconciliation";

export function POST(request: Request) {
  return adminMutation(request, async (adminId) => {
    const mode = getPaymentProviderMode();
    if (!paymentAvailable() || (mode !== "test" && mode !== "live")) {
      throw new ApiError(409, "PAYMENT_RECONCILIATION_UNAVAILABLE", "errors.unavailable");
    }
    await enforceDbRateLimit({
      key: `admin:billing-reconcile:${adminId}`,
      max: 6,
      windowSeconds: 60,
    });
    const db = getDatabase();
    const summary = await reconcileDodoBilling(db, { actorUserId: adminId, minIntentAgeMs: 0 });
    if (!summary) {
      throw new ApiError(409, "PAYMENT_RECONCILIATION_UNAVAILABLE", "errors.unavailable");
    }
    await db.insert(auditLogs).values({
      actorUserId: adminId,
      action: "billing.reconciliation.triggered",
      entityType: "billing_reconciliation",
      entityId: randomUUID(),
      details: summary,
    });
    return summary;
  });
}
