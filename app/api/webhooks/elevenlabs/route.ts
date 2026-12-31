import { NextResponse } from "next/server";
import { getDatabase } from "@/db/client";
import { ApiError } from "@/lib/api-error";
import { getGenerationProviderMode, isElevenLabsWebhookEnabled } from "@/lib/config";
import { assertWritesEnabled } from "@/lib/maintenance";
import { extractClientIp } from "@/lib/net/client-ip";
import { enforceDbRateLimit } from "@/lib/rate-limit";
import {
  ELEVENLABS_WEBHOOK_MAX_BYTES,
  processElevenLabsWebhook,
  verifyElevenLabsWebhookSignature,
} from "@/modules/generation/elevenlabs-webhook";
import { getEffectiveProviderConfig } from "@/modules/generation/providers/config-store";

async function readBoundedBody(request: Request, maxBytes: number): Promise<Uint8Array> {
  const contentLength = request.headers.get("content-length");
  if (contentLength !== null) {
    const parsed = Number(contentLength);
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > maxBytes) {
      throw new ApiError(413, "PAYLOAD_TOO_LARGE", "errors.payloadTooLarge");
    }
  }
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new ApiError(413, "PAYLOAD_TOO_LARGE", "errors.payloadTooLarge");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return combined;
}

export async function POST(request: Request) {
  try {
    await assertWritesEnabled();
    const db = getDatabase();
    const providerCfg = await getEffectiveProviderConfig(db, "elevenlabs");
    const webhookOn = Boolean(providerCfg.endpointConfig.webhookEnabled) || isElevenLabsWebhookEnabled();
    // Keep accepting signed webhooks for already-submitted in-flight jobs even if ElevenLabs is disabled for new requests.
    if (getGenerationProviderMode() !== "live" || !webhookOn) {
      return NextResponse.json({ error: "Webhook disabled" }, { status: 404 });
    }
    const ip = extractClientIp(request.headers);
    await enforceDbRateLimit({ key: `elevenlabs-webhook-ip:${ip}`, max: 120, windowSeconds: 60 });

    const rawBody = await readBoundedBody(request, ELEVENLABS_WEBHOOK_MAX_BYTES);
    const sigHeader = request.headers.get("elevenlabs-signature");
    if (!verifyElevenLabsWebhookSignature(rawBody, sigHeader)) {
      throw new ApiError(401, "INVALID_SIGNATURE", "errors.unauthorized");
    }

    const result = await processElevenLabsWebhook(getDatabase(), rawBody);
    return NextResponse.json(result, { status: 200 });
  } catch (error) {
    if (error instanceof ApiError) {
      return NextResponse.json(
        { error: { code: error.code, messageKey: error.messageKey } },
        { status: error.status, headers: error.retryAfter ? { "Retry-After": String(error.retryAfter) } : undefined },
      );
    }
    return NextResponse.json({ error: { code: "INTERNAL_ERROR", messageKey: "errors.internal" } }, { status: 500 });
  }
}
