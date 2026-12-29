import type { z } from "zod";

export class RequestError extends Error {
  constructor(readonly status: number, readonly code?: string) {
    super(code ?? String(status));
  }
}

export async function requestEnvelope<T>(
  url: string, schema: z.ZodType<T>, method = "GET", body?: unknown, key?: string,
): Promise<T> {
  const response = await fetch(url, {
    method, cache: "no-store",
    headers: { "Content-Type": "application/json", ...(key && { "Idempotency-Key": key }) },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    let code: string | undefined;
    try {
      const payload = (await response.json()) as { error?: { code?: unknown } };
      if (typeof payload?.error?.code === "string") code = payload.error.code;
    } catch {
      // Non-JSON error body
    }
    throw new RequestError(response.status, code);
  }
  const json: unknown = await response.json();
  return schema.parse(json);
}

export async function requestData<T>(
  url: string, schema: z.ZodType<T>, method = "GET", body?: unknown, key?: string,
): Promise<T> {
  const response = await fetch(url, {
    method, cache: "no-store",
    headers: { "Content-Type": "application/json", ...(key && { "Idempotency-Key": key }) },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    let code: string | undefined;
    try {
      const payload = (await response.json()) as { error?: { code?: unknown } };
      if (typeof payload?.error?.code === "string") code = payload.error.code;
    } catch {
      // Non-JSON error body
    }
    throw new RequestError(response.status, code);
  }
  const json: { data: unknown } = await response.json();
  return schema.parse(json.data);
}
