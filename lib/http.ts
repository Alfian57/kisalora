import "server-only";
import { randomUUID } from "node:crypto";
import { connection } from "next/server";
import { z } from "zod";

import { ApiError } from "./api-error";
import { createLogger } from "./logger";

const apiLog = createLogger("api");

export { ApiError } from "./api-error";

const headers = { "Cache-Control": "private, no-store" };

export async function apiResponse<T>(run: () => T | Promise<T>, status = 200) {
  return respond(async () => ({ data: await run() }), status);
}

type ListMeta = {
  nextCursor: string | null;
  hasMore: boolean;
  total?: number;
  page?: number;
  totalPages?: number;
  limit?: number;
};

export async function apiListResponse<T>(
  run: () => Promise<{
    items: T[];
    nextCursor: string | null;
    total?: number;
    page?: number;
    totalPages?: number;
    limit?: number;
  }>,
) {
  return respond(async () => {
    const { items, nextCursor, total, page, totalPages, limit } = await run();
    const meta: ListMeta = {
      nextCursor,
      hasMore: nextCursor !== null,
      ...(total !== undefined ? { total } : {}),
      ...(page !== undefined ? { page } : {}),
      ...(totalPages !== undefined ? { totalPages } : {}),
      ...(limit !== undefined ? { limit } : {}),
    };
    return { data: items, meta };
  }, 200);
}

async function respond<T>(
  run: () => Promise<{ data: T; meta?: ListMeta }>,
  status: number,
) {
  await connection();
  const requestId = randomUUID();
  try {
    const { data, meta } = await run();
    return Response.json({ data, meta: { ...meta, requestId } }, { status, headers });
  } catch (error) {
    if (error instanceof ApiError) {
      const { code, messageKey, status, retryAfter } = error;
      return Response.json({ error: { code, messageKey }, meta: { requestId } }, {
        status, headers: retryAfter ? { ...headers, "Retry-After": String(retryAfter) } : headers,
      });
    }
    if (error instanceof z.ZodError || error instanceof SyntaxError) {
      return Response.json({
        error: { code: "VALIDATION_ERROR", messageKey: "errors.validation" },
        meta: { requestId },
      }, { status: 400, headers });
    }
    apiLog.error("Request failed", { requestId, errorName: error instanceof Error ? error.name : "UnknownError" });
    return Response.json({
      error: { code: "INTERNAL_ERROR", messageKey: "errors.internal" },
      meta: { requestId },
    }, { status: 500, headers });
  }
}

export async function readJson(request: Request, maxBytes = 16_384): Promise<unknown> {
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    throw new ApiError(415, "UNSUPPORTED_MEDIA", "errors.validation");
  }
  if (Number(request.headers.get("content-length")) > maxBytes) {
    throw new ApiError(413, "PAYLOAD_TOO_LARGE", "errors.validation");
  }
  const reader = request.body?.getReader();
  if (!reader) {
    throw new SyntaxError("Missing JSON body.");
  }
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) {
        break;
      }
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        throw new ApiError(413, "PAYLOAD_TOO_LARGE", "errors.validation");
      }
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
  return JSON.parse(text + decoder.decode());
}

export function requireSameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  const host = process.env.APP_URL?.trim() || request.url;
  if (!origin || origin !== new URL(host).origin) {
    throw new ApiError(403, "ORIGIN_FORBIDDEN", "errors.forbidden");
  }
}
