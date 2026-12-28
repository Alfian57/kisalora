import { z } from "zod";
import { getDatabase } from "@/db/client";
import { adminMutation } from "@/lib/auth/api";
import { enforceDbRateLimit } from "@/lib/rate-limit";
import { checkElevenLabsKeyCredits } from "@/modules/generation/providers/elevenlabs-key-pool";

const idSchema = z.uuid();

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return adminMutation(request, async (adminId) => {
    const { id } = await context.params;
    const keyId = idSchema.parse(id);
    const db = getDatabase();
    await enforceDbRateLimit({ key: `admin-el-key-check:${adminId}`, max: 30, windowSeconds: 60 });
    return checkElevenLabsKeyCredits(db, keyId);
  });
}
