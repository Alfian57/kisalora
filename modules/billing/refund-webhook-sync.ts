import { and, desc, eq, inArray, or } from "drizzle-orm";
import type { Transaction } from "@/db/connect";
import { auditLogs, refundRequests } from "@/db/schema";
import type { DodoMode } from "./dodo-provider";
import type { RefundNetworkReferenceType } from "./refund-contracts";

const networkRefTypes = new Set<RefundNetworkReferenceType>([
  "acquirer_reference_number",
  "system_trace_audit_number",
  "retrieval_reference_number",
  "other",
]);

function normalizeNetworkRefType(value: unknown): RefundNetworkReferenceType | null {
  if (typeof value !== "string") return null;
  return networkRefTypes.has(value as RefundNetworkReferenceType)
    ? (value as RefundNetworkReferenceType)
    : "other";
}

function parseOptionalDate(value: unknown): Date | null {
  if (typeof value !== "string") return null;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) ? parsed : null;
}

function extractFeeCents(payload: unknown): number | null {
  if (!payload || typeof payload !== "object") return null;
  const fee = (payload as { fee?: unknown }).fee;
  if (!fee || typeof fee !== "object") return null;
  const amount = (fee as { amount?: unknown }).amount;
  return typeof amount === "number" && Number.isFinite(amount) ? Math.round(amount) : null;
}

export async function syncRefundRequestFromDodoWebhookTx(
  tx: Transaction,
  mode: DodoMode,
  payload: {
    refund_id?: string | null;
    payment_id?: string | null;
    amount?: number | null;
    network_reference?: string | null;
    network_reference_type?: string | null;
    network_reference_updated_at?: string | null;
    metadata?: Record<string, unknown> | null;
    reason?: string | null;
    fee?: unknown;
  },
  outcome: "succeeded" | "failed",
  now: Date,
): Promise<string | null> {
  const refundId = typeof payload.refund_id === "string" && payload.refund_id.trim()
    ? payload.refund_id.trim()
    : null;
  const paymentId = typeof payload.payment_id === "string" && payload.payment_id.trim()
    ? payload.payment_id.trim()
    : null;
  const metaRequestId = typeof payload.metadata?.kisalora_refund_request_id === "string"
    ? payload.metadata.kisalora_refund_request_id.trim()
    : null;

  const conditions = [
    ...(metaRequestId ? [eq(refundRequests.id, metaRequestId)] : []),
    ...(refundId ? [eq(refundRequests.dodoRefundId, refundId)] : []),
    ...(paymentId
      ? [and(
          eq(refundRequests.providerPaymentId, paymentId),
          inArray(refundRequests.status, ["PENDING_REVIEW", "APPROVED_PROCESSING", "REFUNDED"]),
        )]
      : []),
  ];
  if (conditions.length === 0) return null;

  const [existing] = await tx
    .select()
    .from(refundRequests)
    .where(and(eq(refundRequests.paymentMode, mode), or(...conditions)))
    .orderBy(desc(refundRequests.createdAt))
    .limit(1)
    .for("update");
  if (!existing) return null;

  const networkReference = typeof payload.network_reference === "string" && payload.network_reference.trim()
    ? payload.network_reference.trim().slice(0, 120)
    : existing.networkReference;
  const networkReferenceType = payload.network_reference_type
    ? normalizeNetworkRefType(payload.network_reference_type)
    : existing.networkReferenceType;
  const networkReferenceUpdatedAt = parseOptionalDate(payload.network_reference_updated_at)
    ?? (networkReference && !existing.networkReference ? now : existing.networkReferenceUpdatedAt);
  const feeCents = extractFeeCents(payload) ?? existing.refundFeeCents;
  const amountCents = typeof payload.amount === "number" && Number.isFinite(payload.amount)
    ? Math.round(payload.amount)
    : existing.refundedAmountCents;

  if (outcome === "succeeded") {
    await tx
      .update(refundRequests)
      .set({
        status: "REFUNDED",
        dodoRefundId: refundId ?? existing.dodoRefundId,
        refundedAmountCents: amountCents,
        refundFeeCents: feeCents,
        networkReference,
        networkReferenceType,
        networkReferenceUpdatedAt,
        providerFailureCode: null,
        providerFailureMessage: null,
        completedAt: existing.completedAt ?? now,
        updatedAt: now,
      })
      .where(eq(refundRequests.id, existing.id));

    await tx.insert(auditLogs).values({
      actorUserId: existing.reviewedBy ?? existing.ownerUserId,
      action: "billing.refund_request.webhook_succeeded",
      entityType: "refund_request",
      entityId: existing.id,
      details: {
        paymentMode: mode,
        providerPaymentId: paymentId,
        dodoRefundId: refundId ?? existing.dodoRefundId,
        hasNetworkReference: Boolean(networkReference),
      },
    });
    return existing.id;
  }

  // outcome === "failed": only mark FAILED if not already REFUNDED
  if (existing.status === "REFUNDED") return existing.id;
  const failureReason = typeof payload.reason === "string" && payload.reason.trim()
    ? payload.reason.trim().slice(0, 480)
    : "Dodo Payments reported that this refund failed.";

  await tx
    .update(refundRequests)
    .set({
      status: "FAILED",
      dodoRefundId: refundId ?? existing.dodoRefundId,
      providerFailureCode: "PROVIDER_REFUND_FAILED",
      providerFailureMessage: failureReason,
      updatedAt: now,
    })
    .where(eq(refundRequests.id, existing.id));

  await tx.insert(auditLogs).values({
    actorUserId: existing.reviewedBy ?? existing.ownerUserId,
    action: "billing.refund_request.webhook_failed",
    entityType: "refund_request",
    entityId: existing.id,
    details: {
      paymentMode: mode,
      providerPaymentId: paymentId,
      dodoRefundId: refundId ?? existing.dodoRefundId,
      reason: failureReason,
    },
  });
  return existing.id;
}
