import {
  ExternalAccountClient,
  GoogleAuth,
  type ExternalAccountClientOptions,
} from "google-auth-library";
import type { Database } from "@/db/connect";
import type { ProviderCredentialMetadata, ProviderCredentialType } from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { cacheDeleteRaw, cacheGetRaw, cacheSetRaw } from "@/lib/cache/cache-service";
import { isRedisBackendActive } from "@/lib/cache/redis";
import {
  decryptSecret,
  encryptSecret,
  isSecretsEncryptionConfigured,
  sanitizeProviderErrorMessage,
} from "@/lib/crypto/secrets";
import {
  buildVertexApiBaseUrl,
  getEffectiveProviderConfig,
  type EffectiveProviderConfig,
} from "./config-store";
import {
  executeWithProviderKey,
  getDecryptedProviderCredentialById,
  listProviderKeys,
} from "./key-pool";

const CLOUD_PLATFORM_SCOPE = "https://www.googleapis.com/auth/cloud-platform";
const TOKEN_REFRESH_MARGIN_MS = 5 * 60_000;
const VERTEX_TOKEN_CACHE_NS = "secret:vertex-token";

type CachedToken = {
  accessToken: string;
  projectId: string | null;
  expiresAtMs: number;
};

const tokenCache = new Map<string, CachedToken>();
const knownTokenKeys = new Set<string>();

function vertexTokenPurpose(cacheKey: string): string {
  return `vertex-oauth-token-v1:${cacheKey}`;
}

export async function invalidateVertexTokenCacheAsync(keyId?: string | null): Promise<void> {
  if (keyId === undefined) {
    const keysToDelete = new Set<string>([...tokenCache.keys(), ...knownTokenKeys, "adc-server"]);
    tokenCache.clear();
    knownTokenKeys.clear();
    await Promise.allSettled([...keysToDelete].map((k) => cacheDeleteRaw(VERTEX_TOKEN_CACHE_NS, k)));
    return;
  }
  const cacheKey = keyId ?? "adc-server";
  tokenCache.delete(cacheKey);
  knownTokenKeys.delete(cacheKey);
  await cacheDeleteRaw(VERTEX_TOKEN_CACHE_NS, cacheKey).catch(() => undefined);
}

export function invalidateVertexTokenCache(keyId?: string | null): void {
  if (keyId === undefined) {
    const keysToDelete = new Set<string>([...tokenCache.keys(), ...knownTokenKeys, "adc-server"]);
    tokenCache.clear();
    knownTokenKeys.clear();
    for (const k of keysToDelete) {
      void cacheDeleteRaw(VERTEX_TOKEN_CACHE_NS, k).catch(() => undefined);
    }
    return;
  }
  const cacheKey = keyId ?? "adc-server";
  tokenCache.delete(cacheKey);
  knownTokenKeys.delete(cacheKey);
  void cacheDeleteRaw(VERTEX_TOKEN_CACHE_NS, cacheKey).catch(() => undefined);
}

async function mintAccessTokenFromJson(
  credentialType: ProviderCredentialType,
  rawJson: string,
): Promise<{ accessToken: string; projectId: string | null; expiresAtMs: number }> {
  const parsed = JSON.parse(rawJson) as Record<string, unknown>;

  if (credentialType === "gcp_wif_json" || parsed.type === "external_account") {
    const client = ExternalAccountClient.fromJSON(parsed as unknown as ExternalAccountClientOptions);
    if (!client) {
      throw new ApiError(500, "VERTEX_WIF_INIT_FAILED", "errors.unavailable");
    }
    client.scopes = [CLOUD_PLATFORM_SCOPE];
    const tokenResponse = await client.getAccessToken();
    const accessToken = tokenResponse?.token;
    if (!accessToken) {
      throw new ApiError(503, "VERTEX_TOKEN_FAILED", "errors.unavailable");
    }
    const expiryDate = client.credentials?.expiry_date ?? Date.now() + 45 * 60_000;
    const projectId = typeof parsed.quota_project_id === "string" ? parsed.quota_project_id : null;
    return { accessToken, projectId, expiresAtMs: expiryDate };
  }

  // Service Account JSON — processed 100% in memory via google-auth-library (no temp files on disk).
  const auth = new GoogleAuth({
    credentials: parsed,
    scopes: [CLOUD_PLATFORM_SCOPE],
  });
  const client = await auth.getClient();
  const tokenResponse = await client.getAccessToken();
  const accessToken = tokenResponse?.token;
  if (!accessToken) {
    throw new ApiError(503, "VERTEX_TOKEN_FAILED", "errors.unavailable");
  }
  const expiryDate = client.credentials?.expiry_date ?? Date.now() + 45 * 60_000;
  const projectId = typeof parsed.project_id === "string"
    ? parsed.project_id
    : (await auth.getProjectId().catch(() => null));
  return { accessToken, projectId, expiresAtMs: expiryDate };
}

async function mintAccessTokenFromAdc(): Promise<{
  accessToken: string;
  projectId: string | null;
  expiresAtMs: number;
}> {
  const auth = new GoogleAuth({ scopes: [CLOUD_PLATFORM_SCOPE] });
  const client = await auth.getClient();
  const tokenResponse = await client.getAccessToken();
  const accessToken = tokenResponse?.token;
  if (!accessToken) {
    throw new ApiError(503, "VERTEX_ADC_UNAVAILABLE", "errors.unavailable");
  }
  const expiryDate = client.credentials?.expiry_date ?? Date.now() + 45 * 60_000;
  const projectId = await auth.getProjectId().catch(() => null);
  return { accessToken, projectId, expiresAtMs: expiryDate };
}

export async function resolveCachedVertexToken(
  cacheKey: string,
  loader: () => Promise<{ accessToken: string; projectId: string | null; expiresAtMs: number }>,
): Promise<{ accessToken: string; projectId: string | null }> {
  const now = Date.now();
  const cached = tokenCache.get(cacheKey);
  if (cached && cached.expiresAtMs - TOKEN_REFRESH_MARGIN_MS > now) {
    return { accessToken: cached.accessToken, projectId: cached.projectId };
  }

  // L2 encrypted Redis lookup (NEVER stores plaintext access tokens)
  const canUseEncryptedRedis = isRedisBackendActive() && isSecretsEncryptionConfigured();
  if (canUseEncryptedRedis) {
    const ciphertext = await cacheGetRaw(VERTEX_TOKEN_CACHE_NS, cacheKey);
    if (ciphertext) {
      try {
        const plaintext = decryptSecret(ciphertext, vertexTokenPurpose(cacheKey));
        if (plaintext) {
          const parsed = JSON.parse(plaintext) as Partial<CachedToken>;
          if (
            typeof parsed.accessToken === "string"
            && parsed.accessToken.length > 0
            && typeof parsed.expiresAtMs === "number"
            && parsed.expiresAtMs - TOKEN_REFRESH_MARGIN_MS > now
          ) {
            const restored: CachedToken = {
              accessToken: parsed.accessToken,
              projectId: typeof parsed.projectId === "string" ? parsed.projectId : null,
              expiresAtMs: parsed.expiresAtMs,
            };
            tokenCache.set(cacheKey, restored);
            knownTokenKeys.add(cacheKey);
            return { accessToken: restored.accessToken, projectId: restored.projectId };
          }
        }
      } catch {
        // Ignore corrupted/rotated ciphertext and mint fresh token
      }
    }
  }

  const minted = await loader();
  tokenCache.set(cacheKey, minted);
  knownTokenKeys.add(cacheKey);

  if (canUseEncryptedRedis) {
    const ttlSeconds = Math.floor((minted.expiresAtMs - TOKEN_REFRESH_MARGIN_MS - now) / 1_000);
    if (ttlSeconds >= 30) {
      try {
        const encrypted = encryptSecret(JSON.stringify(minted), vertexTokenPurpose(cacheKey));
        await cacheSetRaw(VERTEX_TOKEN_CACHE_NS, cacheKey, encrypted, ttlSeconds);
      } catch {
        // Fail open: L1 cache still holds the freshly minted token
      }
    }
  }

  return { accessToken: minted.accessToken, projectId: minted.projectId };
}

async function getCachedToken(
  cacheKey: string,
  loader: () => Promise<{ accessToken: string; projectId: string | null; expiresAtMs: number }>,
): Promise<{ accessToken: string; projectId: string | null }> {
  return resolveCachedVertexToken(cacheKey, loader);
}

export type VertexAuthContext = {
  accessToken: string;
  projectId: string;
  location: string;
  videoLocation: string;
  videoStorageUri: string | null;
  keyId: string | null;
  authSource: "db_pool" | "adc_env";
};

function resolveProjectId(
  config: EffectiveProviderConfig,
  tokenProjectId: string | null,
  metadata?: ProviderCredentialMetadata,
): string {
  const projectId =
    config.endpointConfig.projectId?.trim()
    || metadata?.projectId?.trim()
    || tokenProjectId?.trim()
    || process.env.VERTEX_AI_PROJECT_ID?.trim()
    || process.env.GOOGLE_CLOUD_PROJECT?.trim();
  if (!projectId) {
    throw new ApiError(503, "VERTEX_PROJECT_ID_MISSING", "errors.unavailable");
  }
  return projectId;
}

/**
 * Executes a Vertex AI operation using the configured authMode:
 * - "auto" (default): uses encrypted DB JSON credential pool when enabled rows exist,
 *   otherwise falls back to server-side ADC / Workload Identity Federation / GOOGLE_APPLICATION_CREDENTIALS.
 * - "db_pool": strictly uses encrypted DB JSON credential pool.
 * - "adc_env": strictly uses server-side ADC / WIF / mounted secret file.
 */
export async function executeWithVertexAuth<T>(
  db: Database,
  operation: (ctx: VertexAuthContext) => Promise<T>,
  options?: { preferredKeyId?: string | null },
): Promise<{ result: T; keyId: string | null }> {
  const config = await getEffectiveProviderConfig(db, "vertex");
  if (!config.enabled) {
    throw new ApiError(503, "PROVIDER_DISABLED", "errors.modelDisabled");
  }

  const authMode = config.endpointConfig.authMode ?? "auto";
  const location = config.endpointConfig.location ?? "global";
  const videoLocation = config.endpointConfig.videoLocation ?? "us-central1";
  const videoStorageUri = config.endpointConfig.videoStorageUri ?? null;

  if (options?.preferredKeyId) {
    return executeWithProviderKey(
      db,
      "vertex",
      async (cred) => {
        const token = await getCachedToken(cred.keyId ?? "vertex-pinned", () =>
          mintAccessTokenFromJson(cred.credentialType, cred.secret),
        );
        const projectId = resolveProjectId(config, token.projectId, cred.metadata);
        return operation({
          accessToken: token.accessToken,
          projectId,
          location,
          videoLocation,
          videoStorageUri,
          keyId: cred.keyId,
          authSource: "db_pool",
        });
      },
      { preferredKeyId: options.preferredKeyId },
    );
  }

  const dbKeys = authMode === "adc_env"
    ? []
    : (await listProviderKeys(db, "vertex")).filter((k) => k.enabled);

  if (authMode === "db_pool" || (authMode === "auto" && dbKeys.length > 0)) {
    return executeWithProviderKey(db, "vertex", async (cred) => {
      const token = await getCachedToken(cred.keyId ?? "vertex-db", () =>
        mintAccessTokenFromJson(cred.credentialType, cred.secret),
      );
      const projectId = resolveProjectId(config, token.projectId, cred.metadata);
      return operation({
        accessToken: token.accessToken,
        projectId,
        location,
        videoLocation,
        videoStorageUri,
        keyId: cred.keyId,
        authSource: "db_pool",
      });
    });
  }

  // Server-side ADC / WIF / GOOGLE_APPLICATION_CREDENTIALS
  const token = await getCachedToken("adc-server", mintAccessTokenFromAdc);
  const projectId = resolveProjectId(config, token.projectId);
  const result = await operation({
    accessToken: token.accessToken,
    projectId,
    location,
    videoLocation,
    videoStorageUri,
    keyId: null,
    authSource: "adc_env",
  });
  return { result, keyId: null };
}

/**
 * Free, read-only connection verification for Admin AI Providers Console.
 * Verifies OAuth2 token minting + queries public publisher model metadata (zero inference cost).
 */
export async function testVertexConnection(
  db: Database,
  options?: { keyId?: string | null },
): Promise<{
  ok: boolean;
  authSource: "db_pool" | "adc_env";
  projectId: string | null;
  location: string;
  status: string;
  error: string | null;
}> {
  const config = await getEffectiveProviderConfig(db, "vertex");
  const location = config.endpointConfig.location ?? "global";

  try {
    let accessToken: string;
    let projectId: string;
    let authSource: "db_pool" | "adc_env";

    if (options?.keyId) {
      const cred = await getDecryptedProviderCredentialById(db, "vertex", options.keyId);
      if (!cred) {
        return {
          ok: false,
          authSource: "db_pool",
          projectId: null,
          location,
          status: "KEY_NOT_FOUND",
          error: "Credential not found or failed decryption.",
        };
      }
      const minted = await mintAccessTokenFromJson(cred.credentialType, cred.secret);
      accessToken = minted.accessToken;
      projectId = resolveProjectId(config, minted.projectId, cred.metadata);
      authSource = "db_pool";
    } else {
      const { result } = await executeWithVertexAuth(db, async (ctx) => ctx);
      accessToken = result.accessToken;
      projectId = result.projectId;
      authSource = result.authSource;
    }

    const baseUrl = buildVertexApiBaseUrl(location);
    const probeUrl = `${baseUrl}/v1/projects/${encodeURIComponent(projectId)}/locations/${encodeURIComponent(location)}/publishers/google/models/gemini-3.5-flash-lite`;
    const response = await fetch(probeUrl, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(15_000),
    });

    if (response.ok || response.status === 404) {
      // 200 or 404 (publisher metadata lookup without inference) proves valid IAM OAuth2 token & Vertex AI endpoint reachability.
      return {
        ok: true,
        authSource,
        projectId,
        location,
        status: "CONNECTED",
        error: null,
      };
    }

    const bodyText = await response.text().catch(() => "");
    return {
      ok: false,
      authSource,
      projectId,
      location,
      status: `HTTP_${response.status}`,
      error: sanitizeProviderErrorMessage(bodyText || `HTTP ${response.status}`),
    };
  } catch (err) {
    return {
      ok: false,
      authSource: options?.keyId ? "db_pool" : "adc_env",
      projectId: config.endpointConfig.projectId ?? null,
      location,
      status: "CONNECTION_FAILED",
      error: sanitizeProviderErrorMessage(err instanceof Error ? err.message : String(err)),
    };
  }
}

export function detectServerAdcHint(): {
  configured: boolean;
  source: "credentials_file" | "gcp_env" | "none";
} {
  if (process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim()) {
    return { configured: true, source: "credentials_file" };
  }
  if (process.env.K_SERVICE || process.env.GOOGLE_CLOUD_PROJECT || process.env.VERTEX_AI_PROJECT_ID) {
    return { configured: true, source: "gcp_env" };
  }
  return { configured: false, source: "none" };
}
