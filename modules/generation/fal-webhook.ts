import { createHash, createPublicKey, verify, type KeyObject } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "@/db/connect";
import { generationJobs, generationOutbox, generationQuotes } from "@/db/schema";
import { createLogger } from "@/lib/logger";
import { assertSafePublicHttpsUrl } from "@/lib/net/ssrf";

const log = createLogger("fal-webhook");

const FAL_JWKS_URL = "https://rest.alpha.fal.ai/.well-known/jwks.json";
const JWKS_CACHE_TTL_MS = 3_600_000;
const REPLAY_WINDOW_SECONDS = 300;
export const FAL_WEBHOOK_MAX_BYTES = 1_048_576;

const jwkSchema = z.object({
  kty: z.literal("OKP"),
  crv: z.literal("Ed25519"),
  x: z.string().min(1),
  kid: z.string().optional(),
});

const jwksSchema = z.object({
  keys: z.array(jwkSchema).min(1),
});

const falWebhookPayloadSchema = z.object({
  request_id: z.string().min(1).max(160),
  gateway_request_id: z.string().optional(),
  status: z.enum(["OK", "ERROR"]),
  error: z.string().nullable().optional(),
  payload: z.unknown().optional(),
});

type CachedJwks = { keys: KeyObject[]; fetchedAt: number };
let jwksCache: CachedJwks | null = null;

async function defaultFetchJwks(): Promise<KeyObject[]> {
  if (jwksCache && Date.now() - jwksCache.fetchedAt < JWKS_CACHE_TTL_MS) {
    return jwksCache.keys;
  }
  const url = await assertSafePublicHttpsUrl(FAL_JWKS_URL, ["fal.ai"]);
  const response = await fetch(url, {
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
    headers: { accept: "application/json" },
  });
  if (!response.ok) {
    throw new Error(`Failed to fetch fal.ai JWKS (${response.status}).`);
  }
  const parsed = jwksSchema.parse((await response.json()) as unknown);
  const keys = parsed.keys.map((jwk) =>
    createPublicKey({ key: { kty: jwk.kty, crv: jwk.crv, x: jwk.x }, format: "jwk" }),
  );
  jwksCache = { keys, fetchedAt: Date.now() };
  return keys;
}

export function clearFalJwksCache() {
  jwksCache = null;
}

export type FalWebhookHeaders = {
  requestId: string;
  userId: string;
  timestamp: string;
  signatureHex: string;
};

export function extractFalWebhookHeaders(headers: Headers): FalWebhookHeaders | null {
  const requestId = headers.get("x-fal-webhook-request-id")?.trim();
  const userId = headers.get("x-fal-webhook-user-id")?.trim();
  const timestamp = headers.get("x-fal-webhook-timestamp")?.trim();
  const signatureHex = headers.get("x-fal-webhook-signature")?.trim();
  if (!requestId || !userId || !timestamp || !signatureHex) return null;
  if (!/^[0-9a-fA-F]+$/.test(signatureHex) || signatureHex.length % 2 !== 0) return null;
  return { requestId, userId, timestamp, signatureHex };
}

export async function verifyFalWebhookSignature(
  rawBody: Buffer,
  headers: FalWebhookHeaders,
  options?: {
    nowSeconds?: number;
    loadKeys?: () => Promise<KeyObject[]>;
  },
): Promise<boolean> {
  const ts = Number.parseInt(headers.timestamp, 10);
  const nowSeconds = options?.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (!Number.isFinite(ts) || Math.abs(nowSeconds - ts) > REPLAY_WINDOW_SECONDS) {
    return false;
  }
  const bodyHash = createHash("sha256").update(rawBody).digest("hex");
  const canonicalMessage = Buffer.from(
    [headers.requestId, headers.userId, headers.timestamp, bodyHash].join("\n"),
    "utf8",
  );
  const signature = Buffer.from(headers.signatureHex, "hex");
  const keys = await (options?.loadKeys ?? defaultFetchJwks)();
  return keys.some((key) => {
    try {
      return verify(null, canonicalMessage, key, signature);
    } catch {
      return false;
    }
  });
}

export async function processFalWebhook(
  db: Database,
  rawBody: Buffer,
  headers: FalWebhookHeaders,
  options?: {
    now?: Date;
    loadKeys?: () => Promise<KeyObject[]>;
  },
): Promise<{ status: number; body: Record<string, unknown> }> {
  const now = options?.now ?? new Date();
  const valid = await verifyFalWebhookSignature(rawBody, headers, {
    nowSeconds: Math.floor(now.getTime() / 1000),
    loadKeys: options?.loadKeys,
  });
  if (!valid) {
    log.warn("Rejected invalid fal.ai webhook signature", { requestId: headers.requestId });
    return { status: 401, body: { error: { code: "INVALID_SIGNATURE", message: "Invalid webhook signature." } } };
  }

  let parsedPayload: z.infer<typeof falWebhookPayloadSchema>;
  try {
    parsedPayload = falWebhookPayloadSchema.parse(JSON.parse(rawBody.toString("utf8")) as unknown);
  } catch {
    return { status: 400, body: { error: { code: "INVALID_PAYLOAD", message: "Malformed webhook payload." } } };
  }

  if (parsedPayload.request_id !== headers.requestId) {
    return { status: 400, body: { error: { code: "REQUEST_ID_MISMATCH", message: "Request ID header does not match body." } } };
  }

  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`fal-webhook:${headers.requestId}`}))`);
    const [job] = await tx
      .select({
        id: generationJobs.id,
        status: generationJobs.status,
        providerState: generationJobs.providerState,
        providerMode: generationQuotes.providerMode,
      })
      .from(generationJobs)
      .innerJoin(generationQuotes, eq(generationQuotes.id, generationJobs.quoteId))
      .where(and(eq(generationJobs.providerRequestId, headers.requestId), eq(generationQuotes.providerMode, "fal")))
      .limit(1);

    if (!job) {
      return { status: 202, body: { accepted: true, matched: false } };
    }

    if (job.status === "COMPLETED" || job.status === "FAILED" || job.status === "CANCELLED") {
      return { status: 200, body: { accepted: true, matched: true, alreadyTerminal: true } };
    }

    // Do NOT race or clobber an active worker lease while it is already PROCESSING/SAVING.
    // Only accelerate pickup if the job is currently waiting in QUEUED state.
    if (job.status === "QUEUED") {
      await tx
        .update(generationJobs)
        .set({ updatedAt: now })
        .where(eq(generationJobs.id, job.id));

      await tx
        .insert(generationOutbox)
        .values({ jobId: job.id, publishedAt: null, notBefore: now })
        .onConflictDoUpdate({
          target: generationOutbox.jobId,
          set: { publishedAt: null, notBefore: now },
        });
    }

    log.info("Accepted fal.ai webhook completion hint", {
      jobId: job.id,
      requestId: headers.requestId,
      webhookStatus: parsedPayload.status,
    });

    return { status: 200, body: { accepted: true, matched: true, jobId: job.id } };
  });
}
