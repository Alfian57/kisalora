import { z } from "zod";
import { accountMutation } from "@/lib/auth/api";
import { approveVoiceProfileVersion } from "@/modules/voice/service";

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return accountMutation(request, async (actorId) => {
    const versionId = z.uuid().parse((await params).id);
    return approveVoiceProfileVersion(actorId, versionId);
  });
}
