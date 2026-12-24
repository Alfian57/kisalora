import { z } from "zod";
import { requireApiAdminAccount } from "@/lib/auth/session";
import { apiResponse } from "@/lib/http";
import { getSupportChatSessionTranscript } from "@/modules/support/monitoring";

export function GET(_request: Request, { params }: { params: Promise<{ sessionId: string }> }) {
  return apiResponse(async () => {
    await requireApiAdminAccount();
    const sessionId = z.uuid().parse((await params).sessionId);
    return getSupportChatSessionTranscript(sessionId);
  });
}
