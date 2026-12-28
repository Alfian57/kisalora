import { z } from "zod";

export class AdminApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message?: string) {
    super(message || code);
    this.name = "AdminApiError";
    this.status = status;
    this.code = code;
  }
}

export async function adminRequest<T>(path: string, init: RequestInit, dataSchema: z.ZodType<T>) {
  const response = await fetch(path, {
    ...init,
    headers: { ...(init.body ? { "Content-Type": "application/json" } : {}), ...init.headers },
  });
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const errParsed = z
      .object({
        error: z.object({
          code: z.string().optional(),
          message: z.string().optional(),
        }).optional(),
      })
      .safeParse(payload);
    throw new AdminApiError(
      response.status,
      errParsed.success && errParsed.data.error?.code ? errParsed.data.error.code : "ADMIN_REQUEST_FAILED",
      errParsed.success && errParsed.data.error?.message ? errParsed.data.error.message : "admin-request-failed",
    );
  }
  const parsed = z.object({ data: dataSchema }).safeParse(payload);
  if (!parsed.success) throw new Error("admin-response-invalid");
  return parsed.data.data;
}
