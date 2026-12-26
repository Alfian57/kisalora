import { NextResponse } from "next/server";
import { getDatabase } from "@/db/client";
import { ApiError } from "@/lib/api-error";
import { getGenerationProviderMode, isFalWebhookEnabled } from "@/lib/config";
import { isMaintenanceEnabled } from "@/lib/maintenance";
import { enforceDbRateLimit } from "@/lib/rate-limit";
import {
  extractFalWebhookHeaders,
  FAL_WEBHOOK_MAX_BYTES,
  processFalWebhook,
} from "@/modules/generation/fal-webhook";

export async function POST(request: Request) {
  if (await isMaintenanceEnabled()) {
    return NextResponse.json(
      { error: { code: "MAINTENANCE", message: "Service is under maintenance." } },
      { status: 503 },
    );
  }
  if (getGenerationProviderMode() !== "fal" || !isFalWebhookEnabled()) {
    return NextResponse.json(
      { error: { code: "FAL_WEBHOOK_DISABLED", message: "fal.ai webhook receiver is not enabled." } },
      { status: 503 },
    );
  }

  const rawContentLength = request.headers.get("content-length");
  if (rawContentLength !== null) {
    const contentLength = Number(rawContentLength);
    if (!Number.isFinite(contentLength) || contentLength < 0) {
      return NextResponse.json(
        { error: { code: "INVALID_WEBHOOK", message: "Invalid content-length header." } },
        { status: 400 },
      );
    }
    if (contentLength > FAL_WEBHOOK_MAX_BYTES) {
      return NextResponse.json(
        { error: { code: "PAYLOAD_TOO_LARGE", message: "Webhook payload exceeds 1 MB limit." } },
        { status: 413 },
      );
    }
  }

  const webhookHeaders = extractFalWebhookHeaders(request.headers);
  if (!webhookHeaders) {
    return NextResponse.json(
      { error: { code: "MISSING_SIGNATURE", message: "Missing fal.ai webhook signature headers." } },
      { status: 401 },
    );
  }

  const sourceIp = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim()
    || request.headers.get("x-real-ip")?.trim()
    || "unknown";
  try {
    await enforceDbRateLimit({
      key: `fal-webhook-ip:${sourceIp}`,
      max: 120,
      windowSeconds: 60,
    });
  } catch (error) {
    if (error instanceof ApiError && error.status === 429) {
      return NextResponse.json(
        { error: { code: "RATE_LIMITED", message: "Too many webhook deliveries." } },
        { status: 429 },
      );
    }
    throw error;
  }

  if (!request.body) {
    return NextResponse.json(
      { error: { code: "INVALID_WEBHOOK", message: "Missing webhook body." } },
      { status: 400 },
    );
  }
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > FAL_WEBHOOK_MAX_BYTES) {
        await reader.cancel().catch(() => undefined);
        return NextResponse.json(
          { error: { code: "PAYLOAD_TOO_LARGE", message: "Webhook payload exceeds 1 MB limit." } },
          { status: 413 },
        );
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const rawBuffer = Buffer.concat(chunks.map((c) => Buffer.from(c)));

  const result = await processFalWebhook(getDatabase(), rawBuffer, webhookHeaders);
  return NextResponse.json(result.body, { status: result.status });
}
