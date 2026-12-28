import { z } from "zod";
import { getDatabase } from "@/db/client";
import { adminMutation } from "@/lib/auth/api";
import { ApiError } from "@/lib/api-error";
import { syncElevenLabsModelCatalog } from "@/modules/generation/elevenlabs-sync";

const syncInputSchema = z.strictObject({});

export function POST(request: Request) {
  return adminMutation(request, async () => {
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
    return syncElevenLabsModelCatalog(getDatabase());
  });
}
