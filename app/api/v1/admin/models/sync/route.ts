import { z } from "zod";
import { getDatabase } from "@/db/client";
import { adminMutation } from "@/lib/auth/api";
import { ApiError } from "@/lib/api-error";
import { syncFalModelCatalog } from "@/modules/generation/fal-sync";

const syncInputSchema = z.strictObject({});

export function POST(request: Request) {
  return adminMutation(request, async (adminId) => {
    const raw = (await request.text()).trim();
    if (raw.length > 0) {
      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(raw);
      } catch {
        throw new ApiError(400, "INVALID_JSON", "errors.invalidJson");
      }
      syncInputSchema.parse(parsedJson);
    }
    return syncFalModelCatalog(getDatabase(), adminId);
  });
}
