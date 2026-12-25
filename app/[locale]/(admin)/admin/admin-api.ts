import { z } from "zod";

export async function adminRequest<T>(path: string, init: RequestInit, dataSchema: z.ZodType<T>) {
  const response = await fetch(path, {
    ...init,
    headers: { ...(init.body ? { "Content-Type": "application/json" } : {}), ...init.headers },
  });
  if (!response.ok) throw new Error("admin-request-failed");
  const payload: unknown = await response.json().catch(() => null);
  const parsed = z.object({ data: dataSchema }).safeParse(payload);
  if (!parsed.success) throw new Error("admin-response-invalid");
  return parsed.data.data;
}
