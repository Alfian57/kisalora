import type { Transaction } from "@/db/connect";
import { auditLogs } from "@/db/schema";
import { sanitizeProviderErrorMessage } from "@/lib/crypto/secrets";

const redactedKeyPattern =
  /(password|secret|token|apikey|api_key|credential|authorization|cookie|private_?key|encrypted_?key|service_?account)/i;

const MAX_SANITIZE_DEPTH = 6;

function redactValue(value: unknown, depth: number, seen: WeakSet<object>): unknown {
  if (value === null || value === undefined) return null;
  if (typeof value === "boolean" || typeof value === "number") return value;
  if (typeof value === "string") return sanitizeProviderErrorMessage(value, 500);
  if (typeof value !== "object") return sanitizeProviderErrorMessage(String(value), 500);
  if (depth >= MAX_SANITIZE_DEPTH) return "[object]";
  if (seen.has(value)) return "[circular]";
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      return value.map((item) => redactValue(item, depth + 1, seen));
    }
    const clean: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      if (redactedKeyPattern.test(key)) continue;
      clean[key.slice(0, 64)] = redactValue(entry, depth + 1, seen);
    }
    return clean;
  } finally {
    seen.delete(value);
  }
}

function sanitizeJsonValue(value: unknown, depth = 0): string | number | boolean | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "boolean" || typeof value === "number") return value;
  if (typeof value === "string") return sanitizeProviderErrorMessage(value, 500);
  if (depth >= MAX_SANITIZE_DEPTH) return "[object]";
  try {
    return sanitizeProviderErrorMessage(JSON.stringify(redactValue(value, depth, new WeakSet())), 500);
  } catch {
    return "[unserializable]";
  }
}

export function sanitizeAuditDetails(
  raw: Record<string, unknown>,
): Record<string, string | number | boolean | null> {
  const out: Record<string, string | number | boolean | null> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (redactedKeyPattern.test(key)) continue;
    out[key.slice(0, 64)] = sanitizeJsonValue(value);
  }
  return out;
}

export async function recordConfigAudit(
  tx: Transaction,
  input: {
    actorUserId: string | null;
    action: string;
    entityType: string;
    entityId: string;
    before?: Record<string, unknown> | null;
    after?: Record<string, unknown> | null;
    summary?: string;
    extra?: Record<string, unknown>;
  },
) {
  const details = sanitizeAuditDetails({
    ...(input.summary ? { summary: input.summary } : {}),
    ...(input.before ? { before: input.before } : {}),
    ...(input.after ? { after: input.after } : {}),
    ...(input.extra ?? {}),
  });
  await tx.insert(auditLogs).values({
    actorUserId: input.actorUserId,
    action: input.action.slice(0, 80),
    entityType: input.entityType.slice(0, 48),
    entityId: input.entityId,
    details,
  });
}
