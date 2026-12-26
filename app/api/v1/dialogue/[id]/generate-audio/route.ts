import { randomUUID } from "node:crypto";
import { z } from "zod";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { idempotencyKey } from "@/modules/generation/contracts";
import {
  generateDialogueAudio,
  generateDialogueAudioInput,
} from "@/modules/voice/service";

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return accountMutation(
    request,
    async (ownerId) => {
      const dialogueId = z.uuid().parse((await params).id);
      const rawKey = request.headers.get("idempotency-key")?.trim() || `dialogue-tts-${dialogueId}-${randomUUID()}`;
      const key = idempotencyKey.parse(rawKey);
      const rawBody = await readJson(request).catch(() => ({}));
      const input = generateDialogueAudioInput.parse(rawBody ?? {});
      return generateDialogueAudio(ownerId, dialogueId, key, input);
    },
    202,
  );
}
