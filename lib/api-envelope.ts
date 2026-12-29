import { z } from "zod";

/**
 * Client-safe Zod schema matching `apiListResponse` from `lib/http.ts`:
 * `{ data: T[], nextCursor?: string | null, total?: number }`.
 */
export function listEnvelopeSchema<T extends z.ZodTypeAny>(item: T) {
  return z.object({
    data: z.array(item),
    nextCursor: z.string().nullable().optional(),
    total: z.number().int().nonnegative().optional(),
  });
}

/**
 * Client-safe Zod schema matching single-object `{ data: T }` API responses.
 */
export function dataEnvelopeSchema<T extends z.ZodTypeAny>(item: T) {
  return z.object({
    data: item,
  });
}
