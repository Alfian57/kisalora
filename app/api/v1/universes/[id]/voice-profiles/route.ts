import { z } from "zod";
import { accountMutation } from "@/lib/auth/api";
import { requireApiAccount } from "@/lib/auth/session";
import { apiResponse, readJson } from "@/lib/http";
import {
  createVoiceProfile,
  createVoiceProfileInput,
  listVoiceProfiles,
} from "@/modules/voice/service";

export function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  return apiResponse(async () => {
    const { id: actorId } = await requireApiAccount();
    const universeId = z.uuid().parse((await params).id);
    return listVoiceProfiles(actorId, universeId);
  });
}

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return accountMutation(
    request,
    async (actorId) => {
      const universeId = z.uuid().parse((await params).id);
      const input = createVoiceProfileInput.parse(await readJson(request));
      return createVoiceProfile(actorId, universeId, input);
    },
    201,
  );
}
