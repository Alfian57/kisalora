import { getDatabase } from "@/db/client";
import { ApiError } from "@/lib/api-error";
import { getPaymentProviderMode, paymentAvailable } from "@/lib/config";
import { apiResponse } from "@/lib/http";
import { assertWritesEnabled } from "@/lib/maintenance";
import { resolveClientIp } from "@/lib/net/client-ip";
import { enforceDbRateLimit } from "@/lib/rate-limit";
import { processDodoWebhook } from "@/modules/billing/service";

const maximumWebhookBytes = 1_000_000;

async function readWebhookBody(request: Request) {
  const rawContentLength = request.headers.get("content-length");
  if (rawContentLength !== null) {
    const declaredSize = Number(rawContentLength);
    if (!Number.isFinite(declaredSize) || declaredSize < 0) {
      throw new ApiError(400, "INVALID_WEBHOOK", "errors.validation");
    }
    if (declaredSize > maximumWebhookBytes) {
      throw new ApiError(413, "PAYLOAD_TOO_LARGE", "errors.payloadTooLarge");
    }
  }
  if (!request.body) throw new ApiError(400, "INVALID_WEBHOOK", "errors.validation");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maximumWebhookBytes) {
        await reader.cancel().catch(() => undefined);
        throw new ApiError(413, "PAYLOAD_TOO_LARGE", "errors.payloadTooLarge");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))).toString("utf8");
}

export async function POST(request: Request) {
  const mode = getPaymentProviderMode();
  if (!paymentAvailable() || (mode !== "test" && mode !== "live")) return new Response(null, { status: 404 });
  return apiResponse(async () => {
    await assertWritesEnabled();
    const ip = resolveClientIp(request.headers) ?? "unknown";
    await enforceDbRateLimit({
      key: `webhook:dodo:${ip}`,
      max: 120,
      windowSeconds: 60,
    });
    return processDodoWebhook(getDatabase(), await readWebhookBody(request), request.headers);
  });
}
