import { z } from "zod";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { enforceDbRateLimit } from "@/lib/rate-limit";
import { auditShotAudioVideo } from "@/modules/story/audio-audit";

const audioAuditInput = z.strictObject({
  useMultimodal: z.boolean().default(false),
  providerProcessingAccepted: z.boolean().optional(),
});

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return accountMutation(request, async (actorId) => {
    await enforceDbRateLimit({
      key: `audio-audit:${actorId}`,
      max: 15,
      windowSeconds: 60,
    });
    const shotId = z.uuid().parse((await params).id);
    const hasJson = request.headers.get("content-type")?.toLowerCase().includes("application/json");
    const body = hasJson ? audioAuditInput.parse(await readJson(request, 16_000)) : { useMultimodal: false };
    return auditShotAudioVideo(actorId, shotId, body);
  });
}
