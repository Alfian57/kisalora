import { createHmac, timingSafeEqual } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "@/db/connect";
import { generationJobs, generationOutbox, generationQuotes } from "@/db/schema";
import { getElevenLabsWebhookSecret } from "@/lib/config";
import { cacheSetRaw } from "@/lib/cache/cache-service";

export const ELEVENLABS_WEBHOOK_MAX_BYTES = 1_048_576; // 1 MB
const REPLAY_TOLERANCE_SECONDS = 1800; // 30 minutes (official ElevenLabs spec)

export function parseElevenLabsSignatureHeader(headerValue: string | null): { timestamp: number; signatureHex: string } | null {
  if (!headerValue) return null;
  let timestamp: number | null = null;
  let signatureHex: string | null = null;
  for (const part of headerValue.split(",")) {
    const [k, v] = part.trim().split("=", 2);
    if (k === "t" && v && /^\d{9,12}$/.test(v)) {
      timestamp = Number.parseInt(v, 10);
    } else if (k === "v0" && v && /^[a-f0-9]{64}$/i.test(v)) {
      signatureHex = v.toLowerCase();
    }
  }
  if (timestamp === null || !signatureHex) return null;
  return { timestamp, signatureHex };
}

export function verifyElevenLabsWebhookSignature(
  rawBody: Uint8Array | string,
  signatureHeader: string | null,
  secret: string | undefined = getElevenLabsWebhookSecret(),
  nowSeconds = Math.floor(Date.now() / 1000),
): boolean {
  if (!secret || secret.trim().length < 8) return false;
  const parsed = parseElevenLabsSignatureHeader(signatureHeader);
  if (!parsed) return false;
  if (Math.abs(nowSeconds - parsed.timestamp) > REPLAY_TOLERANCE_SECONDS) return false;

  const bodyText = typeof rawBody === "string" ? rawBody : Buffer.from(rawBody).toString("utf8");
  const signedPayload = `${parsed.timestamp}.${bodyText}`;
  const expectedHex = createHmac("sha256", secret).update(signedPayload, "utf8").digest("hex");
  const expectedBuf = Buffer.from(expectedHex, "hex");
  const actualBuf = Buffer.from(parsed.signatureHex, "hex");
  if (expectedBuf.length !== actualBuf.length) return false;
  return timingSafeEqual(expectedBuf, actualBuf);
}

const webhookPayloadSchema = z.object({
  type: z.string().optional(),
  event_timestamp: z.number().optional(),
  data: z.object({
    id: z.string().max(160).optional(),
    generation_id: z.string().max(160).optional(),
    lipsync_id: z.string().max(160).optional(),
    dubbing_id: z.string().max(160).optional(),
    project_id: z.string().max(160).optional(),
    status: z.string().max(48).optional(),
  }).optional(),
  id: z.string().max(160).optional(),
  generation_id: z.string().max(160).optional(),
  lipsync_id: z.string().max(160).optional(),
  dubbing_id: z.string().max(160).optional(),
  project_id: z.string().max(160).optional(),
});

export async function processElevenLabsWebhook(db: Database, rawBody: Uint8Array, now = new Date()) {
  let json: unknown;
  try {
    json = JSON.parse(Buffer.from(rawBody).toString("utf8"));
  } catch {
    return { accepted: false as const, reason: "INVALID_JSON" };
  }
  const parsed = webhookPayloadSchema.safeParse(json);
  if (!parsed.success) return { accepted: false as const, reason: "INVALID_PAYLOAD" };

  const requestId =
    parsed.data.data?.id
    || parsed.data.data?.generation_id
    || parsed.data.data?.lipsync_id
    || parsed.data.data?.dubbing_id
    || parsed.data.data?.project_id
    || parsed.data.id
    || parsed.data.generation_id
    || parsed.data.lipsync_id
    || parsed.data.dubbing_id
    || parsed.data.project_id;
  if (!requestId) return { accepted: true as const, accelerated: false };

  const outcome = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`elevenlabs-webhook:${requestId}`}))`);
    const [job] = await tx
      .select({
        id: generationJobs.id,
        status: generationJobs.status,
        providerState: generationJobs.providerState,
      })
      .from(generationJobs)
      .innerJoin(generationQuotes, eq(generationQuotes.id, generationJobs.quoteId))
      .where(and(eq(generationJobs.providerRequestId, requestId), eq(generationQuotes.providerMode, "elevenlabs")))
      .limit(1);
    const eligible =
      job
      && (job.status === "QUEUED" || (job.status === "PROCESSING" && job.providerState === "SUBMITTED"));
    if (!eligible) {
      return { accepted: true as const, accelerated: false as const };
    }
    await tx
      .update(generationOutbox)
      .set({ publishedAt: null, notBefore: now })
      .where(eq(generationOutbox.jobId, job.id));
    return { accepted: true as const, accelerated: true as const, jobId: job.id };
  });

  if (outcome.accelerated) {
    // Best-effort wake hint so an active waitForAsyncResult polling loop checks immediately without stealing leaseUntil.
    await cacheSetRaw("elevenlabs-webhook-wake", requestId, "1", 120).catch(() => undefined);
  }
  return outcome;
}
