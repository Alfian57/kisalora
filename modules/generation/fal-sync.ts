import { and, eq } from "drizzle-orm";
import type { Database } from "@/db/connect";
import { auditLogs, generationModelCatalog, type PriceDriftStatus } from "@/db/schema";
import {
  aspectRatios,
  MODEL_API_COST_CEILING_MICRO_USD_PER_CREDIT,
  type AspectRatio,
  type EndFrameParamName,
  type ModelCapabilities,
  type ModelDurationSpec,
} from "./model-registry";

const FAL_PLATFORM_ORIGIN = "https://api.fal.ai";
const KNOWN_END_FRAME_PARAMS: readonly EndFrameParamName[] = [
  "tail_image_url",
  "end_image_url",
  "last_frame_url",
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function findInputProperties(openApiDoc: unknown): Record<string, unknown> | null {
  if (!isRecord(openApiDoc)) return null;
  const components = isRecord(openApiDoc.components) ? openApiDoc.components : null;
  const schemas = components && isRecord(components.schemas) ? components.schemas : null;
  if (!schemas) return null;

  // Prefer schema ending with "Input" or containing "prompt" / "image_url"
  const entries = Object.entries(schemas);
  const prioritized = entries.sort(([a], [b]) => {
    const aScore = a.toLowerCase().endsWith("input") ? 0 : 1;
    const bScore = b.toLowerCase().endsWith("input") ? 0 : 1;
    return aScore - bScore;
  });
  for (const [, schema] of prioritized) {
    if (!isRecord(schema) || !isRecord(schema.properties)) continue;
    const props = schema.properties;
    if ("prompt" in props || "image_url" in props || "start_image_url" in props || "duration" in props) {
      return props;
    }
  }
  return null;
}

function parseNumericCandidates(values: unknown[]): number[] {
  const nums: number[] = [];
  for (const item of values) {
    if (typeof item === "number" && Number.isFinite(item) && item > 0) {
      nums.push(Math.round(item));
    } else if (typeof item === "string") {
      const match = item.trim().match(/^(\d+(?:\.\d+)?)s?$/i);
      if (match) {
        const parsed = Math.round(Number(match[1]));
        if (Number.isFinite(parsed) && parsed > 0) nums.push(parsed);
      }
    }
  }
  return [...new Set(nums)].sort((a, b) => a - b);
}

function parseDurationSchema(
  prop: Record<string, unknown>,
  fallback?: ModelDurationSpec,
): ModelDurationSpec | undefined {
  const anyOfList = Array.isArray(prop.anyOf) ? prop.anyOf : Array.isArray(prop.oneOf) ? prop.oneOf : [];
  const mergedEnums: unknown[] = [
    ...(Array.isArray(prop.enum) ? prop.enum : []),
    ...anyOfList.flatMap((variant) => (isRecord(variant) && Array.isArray(variant.enum) ? variant.enum : [])),
  ];

  const rawType = typeof prop.type === "string"
    ? prop.type
    : anyOfList.find((v) => isRecord(v) && (v.type === "string" || v.type === "integer" || v.type === "number"))
      ? String((anyOfList.find((v) => isRecord(v) && (v.type === "string" || v.type === "integer" || v.type === "number")) as Record<string, unknown>).type)
      : fallback?.wireType === "number"
        ? "integer"
        : "string";

  const wireType: "string" | "number" = rawType === "integer" || rawType === "number" ? "number" : "string";

  if (mergedEnums.length > 0) {
    const allowed = parseNumericCandidates(mergedEnums);
    if (allowed.length > 0) {
      const rawDefault = parseNumericCandidates([prop.default])[0];
      return {
        mode: "enum",
        allowedSeconds: allowed,
        minSeconds: allowed[0]!,
        maxSeconds: allowed[allowed.length - 1]!,
        defaultSeconds: rawDefault && allowed.includes(rawDefault) ? rawDefault : allowed[0]!,
        wireType,
        supportsAutoSplit: fallback?.supportsAutoSplit ?? true,
      };
    }
  }

  const min = typeof prop.minimum === "number" && Number.isFinite(prop.minimum) ? Math.max(1, Math.round(prop.minimum)) : null;
  const max = typeof prop.maximum === "number" && Number.isFinite(prop.maximum) ? Math.max(1, Math.round(prop.maximum)) : null;
  if (min !== null && max !== null && max >= min) {
    const rawDefault = parseNumericCandidates([prop.default])[0];
    return {
      mode: "range",
      minSeconds: min,
      maxSeconds: max,
      stepSeconds: typeof prop.multipleOf === "number" && prop.multipleOf >= 1 ? Math.round(prop.multipleOf) : 1,
      defaultSeconds: rawDefault && rawDefault >= min && rawDefault <= max ? rawDefault : Math.min(max, Math.max(min, 5)),
      wireType,
      supportsAutoSplit: fallback?.supportsAutoSplit ?? true,
    };
  }
  return fallback;
}

/**
 * Pure parser converting a fal.ai OpenAPI 3.0/3.1 model schema into normalized Kisalora capabilities.
 */
export function parseFalOpenApiCapabilities(
  openApiDoc: unknown,
  fallback: ModelCapabilities,
): Partial<ModelCapabilities> {
  const props = findInputProperties(openApiDoc);
  if (!props) return {};

  const patch: Partial<ModelCapabilities> = {};

  if (isRecord(props.duration)) {
    const parsedDuration = parseDurationSchema(props.duration, fallback.durationSpec);
    if (parsedDuration) {
      patch.durationSpec = parsedDuration;
      patch.durationSeconds = parsedDuration.defaultSeconds;
    }
  }

  if (isRecord(props.aspect_ratio) && Array.isArray(props.aspect_ratio.enum)) {
    const allowedSet = new Set<string>(aspectRatios);
    const matched = props.aspect_ratio.enum
      .filter((item): item is AspectRatio => typeof item === "string" && allowedSet.has(item));
    if (matched.length > 0) {
      patch.supportedAspectRatios = matched;
    }
  }

  if (isRecord(props.resolution) && Array.isArray(props.resolution.enum)) {
    const resolutions = props.resolution.enum.filter((item): item is string => typeof item === "string" && item.length <= 16);
    if (resolutions.length > 0) {
      patch.supportedResolutions = resolutions;
    }
  }

  for (const paramName of KNOWN_END_FRAME_PARAMS) {
    if (paramName in props) {
      patch.endFrameParam = paramName;
      break;
    }
  }

  if ("negative_prompt" in props) {
    patch.supportsNegativePrompt = true;
  }
  if ("audio_url" in props) {
    patch.supportsAudioInput = true;
  }
  if ("generate_audio" in props) {
    patch.supportsNativeAudio = true;
  }
  if (isRecord(props.prompt) && typeof props.prompt.maxLength === "number" && props.prompt.maxLength >= 200) {
    patch.maxInputChars = Math.min(8_000, Math.round(props.prompt.maxLength));
  }

  return patch;
}

export function evaluatePriceDrift(input: {
  unitPriceUsd: number;
  unit: string;
  modelCredits: number;
  defaultDurationSeconds?: number;
}): {
  estimatedRunMicroUsd: number;
  ceilingMicroUsd: number;
  priceDriftStatus: PriceDriftStatus;
  recommendedCredits: number;
} {
  const duration = input.defaultDurationSeconds ?? 5;
  const normalizedUnit = input.unit.trim().toLowerCase();
  const multiplier = normalizedUnit === "second" || normalizedUnit === "seconds" ? duration : 1;
  const estimatedRunMicroUsd = Math.max(0, Math.round(input.unitPriceUsd * multiplier * 1_000_000));
  const ceilingMicroUsd = input.modelCredits * MODEL_API_COST_CEILING_MICRO_USD_PER_CREDIT;
  const ratio = ceilingMicroUsd > 0 ? estimatedRunMicroUsd / ceilingMicroUsd : 0;
  const priceDriftStatus: PriceDriftStatus =
    ratio > 1 ? "exceeded" : ratio >= 0.9 ? "warning" : "ok";
  const recommendedCredits = Math.max(
    1,
    Math.ceil(estimatedRunMicroUsd / MODEL_API_COST_CEILING_MICRO_USD_PER_CREDIT),
  );
  return {
    estimatedRunMicroUsd,
    ceilingMicroUsd,
    priceDriftStatus,
    recommendedCredits,
  };
}

export type FalSyncModelResult = {
  code: string;
  endpoint: string;
  updated: boolean;
  skippedReason?: string;
  maxDurationSeconds?: number;
  priceDriftStatus: PriceDriftStatus;
  syncedUnitPriceMicroUsd: number | null;
};

export async function syncFalModelCatalog(
  db: Database,
  actorId?: string | null,
  fetcher: typeof fetch = fetch,
): Promise<{
  syncedCount: number;
  skippedCount: number;
  driftAlerts: number;
  mode: "live_api" | "offline_fallback";
  results: FalSyncModelResult[];
}> {
  const apiKey = process.env.FAL_KEY?.trim();
  const rows = await db
    .select()
    .from(generationModelCatalog)
    .where(and(eq(generationModelCatalog.active, true), eq(generationModelCatalog.provider, "fal")));

  if (!apiKey) {
    return {
      syncedCount: 0,
      skippedCount: rows.length,
      driftAlerts: 0,
      mode: "offline_fallback",
      results: rows.map((row) => ({
        code: row.code,
        endpoint: row.endpoint,
        updated: false,
        skippedReason: "FAL_KEY_NOT_CONFIGURED",
        maxDurationSeconds: row.capabilities?.durationSpec?.maxSeconds ?? row.capabilities?.durationSeconds,
        priceDriftStatus: row.priceDriftStatus,
        syncedUnitPriceMicroUsd: row.syncedUnitPriceMicroUsd,
      })),
    };
  }

  const headers = {
    Authorization: `Key ${apiKey}`,
    Accept: "application/json",
  };
  const now = new Date();
  const results: FalSyncModelResult[] = [];
  let syncedCount = 0;
  let skippedCount = 0;
  let driftAlerts = 0;

  for (const row of rows) {
    if (!row.endpoint) {
      skippedCount += 1;
      continue;
    }
    const existingCaps: ModelCapabilities = row.capabilities ?? {};
    if (existingCaps.syncSource === "admin_override") {
      skippedCount += 1;
      results.push({
        code: row.code,
        endpoint: row.endpoint,
        updated: false,
        skippedReason: "ADMIN_OVERRIDE_LOCKED",
        maxDurationSeconds: existingCaps.durationSpec?.maxSeconds ?? existingCaps.durationSeconds,
        priceDriftStatus: row.priceDriftStatus,
        syncedUnitPriceMicroUsd: row.syncedUnitPriceMicroUsd,
      });
      continue;
    }

    try {
      const modelUrl = new URL("/v1/models", FAL_PLATFORM_ORIGIN);
      modelUrl.searchParams.set("endpoint_id", row.endpoint);
      modelUrl.searchParams.set("expand", "openapi-3.0");

      const pricingUrl = new URL("/v1/models/pricing", FAL_PLATFORM_ORIGIN);
      pricingUrl.searchParams.set("endpoint_id", row.endpoint);

      const [modelRes, pricingRes] = await Promise.all([
        fetcher(modelUrl, { headers, signal: AbortSignal.timeout(10_000) }),
        fetcher(pricingUrl, { headers, signal: AbortSignal.timeout(10_000) }),
      ]);

      let mergedCaps: ModelCapabilities = { ...existingCaps };
      if (modelRes.ok) {
        const body: unknown = await modelRes.json();
        const modelsArr = isRecord(body) && Array.isArray(body.models) ? body.models : [];
        const first = modelsArr.find((m) => isRecord(m) && m.endpoint_id === row.endpoint) ?? modelsArr[0];
        if (isRecord(first) && first.openapi) {
          const patch = parseFalOpenApiCapabilities(first.openapi, existingCaps);
          mergedCaps = {
            ...existingCaps,
            ...patch,
            syncSource: "fal_openapi",
            lastSyncedAt: now.toISOString(),
          };
        }
      }

      let syncedUnitPriceMicroUsd = row.syncedUnitPriceMicroUsd;
      let priceDriftStatus: PriceDriftStatus = row.priceDriftStatus;
      if (pricingRes.ok) {
        const pBody: unknown = await pricingRes.json();
        const pricesArr = isRecord(pBody) && Array.isArray(pBody.prices) ? pBody.prices : [];
        const entry = pricesArr.find((p) => isRecord(p) && p.endpoint_id === row.endpoint) ?? pricesArr[0];
        if (isRecord(entry) && typeof entry.unit_price === "number" && typeof entry.unit === "string") {
          const drift = evaluatePriceDrift({
            unitPriceUsd: entry.unit_price,
            unit: entry.unit,
            modelCredits: row.credits,
            defaultDurationSeconds: mergedCaps.durationSpec?.defaultSeconds ?? mergedCaps.durationSeconds ?? 5,
          });
          syncedUnitPriceMicroUsd = drift.estimatedRunMicroUsd;
          priceDriftStatus = drift.priceDriftStatus;
        }
      }

      if (priceDriftStatus !== "ok") driftAlerts += 1;
      await db
        .update(generationModelCatalog)
        .set({
          capabilities: mergedCaps,
          syncedUnitPriceMicroUsd,
          priceDriftStatus,
          lastSyncedAt: now,
        })
        .where(eq(generationModelCatalog.id, row.id));

      syncedCount += 1;
      results.push({
        code: row.code,
        endpoint: row.endpoint,
        updated: true,
        maxDurationSeconds: mergedCaps.durationSpec?.maxSeconds ?? mergedCaps.durationSeconds,
        priceDriftStatus,
        syncedUnitPriceMicroUsd,
      });
    } catch {
      skippedCount += 1;
      results.push({
        code: row.code,
        endpoint: row.endpoint,
        updated: false,
        skippedReason: "FAL_FETCH_FAILED",
        maxDurationSeconds: existingCaps.durationSpec?.maxSeconds ?? existingCaps.durationSeconds,
        priceDriftStatus: row.priceDriftStatus,
        syncedUnitPriceMicroUsd: row.syncedUnitPriceMicroUsd,
      });
    }
  }

  if (actorId) {
    await db.insert(auditLogs).values({
      actorUserId: actorId,
      action: "models.fal.synced",
      entityType: "model_catalog",
      entityId: rows[0]?.id ?? actorId,
      details: { syncedCount, skippedCount, driftAlerts },
    });
  }

  return { syncedCount, skippedCount, driftAlerts, mode: "live_api", results };
}
