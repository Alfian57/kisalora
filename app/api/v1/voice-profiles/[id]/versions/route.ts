import { z } from "zod";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import {
  createVoiceProfileVersion,
  createVoiceProfileVersionInput,
} from "@/modules/voice/service";

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return accountMutation(
    request,
    async (actorId) => {
      const profileId = z.uuid().parse((await params).id);
      const input = createVoiceProfileVersionInput.parse(await readJson(request));
      return createVoiceProfileVersion(actorId, profileId, input);
    },
    201,
  );
}
