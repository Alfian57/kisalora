import type { z } from "zod";

export class RequestError extends Error {
  constructor(readonly status: number) {
    super(String(status));
  }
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
  if (!response.ok) throw new RequestError(response.status);
  const json: { data: unknown } = await response.json();
  return schema.parse(json.data);
}
