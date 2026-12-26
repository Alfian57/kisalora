import { z } from "zod";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import {
  deleteVoiceProfile,
  updateVoiceProfile,
  updateVoiceProfileInput,
} from "@/modules/voice/service";

export function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return accountMutation(request, async (actorId) => {
    const profileId = z.uuid().parse((await params).id);
    const input = updateVoiceProfileInput.parse(await readJson(request));
    return updateVoiceProfile(actorId, profileId, input);
  });
}

export function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return accountMutation(request, async (actorId) => {
    const profileId = z.uuid().parse((await params).id);
    return deleteVoiceProfile(actorId, profileId);
  });
}
