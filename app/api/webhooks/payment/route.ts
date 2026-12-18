import { getDatabase } from "@/db/client";
import { ApiError } from "@/lib/api-error";
import { getPaymentProviderMode, paymentAvailable } from "@/lib/config";
import { apiResponse } from "@/lib/http";
import { assertWritesEnabled } from "@/lib/maintenance";
import { processDodoWebhook } from "@/modules/billing/service";

const maximumWebhookBytes = 1_000_000;

async function readWebhookBody(request: Request) {
  const declaredSize = Number(request.headers.get("content-length") ?? 0);
  if (declaredSize > maximumWebhookBytes) throw new ApiError(413, "PAYLOAD_TOO_LARGE", "errors.payloadTooLarge");
  if (!request.body) throw new ApiError(400, "INVALID_WEBHOOK", "errors.validation");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maximumWebhookBytes) throw new ApiError(413, "PAYLOAD_TOO_LARGE", "errors.payloadTooLarge");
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
    return processDodoWebhook(getDatabase(), await readWebhookBody(request), request.headers);
  });
}
