import { z } from "zod";
import { accountMutation } from "@/lib/auth/api";
import { readJson } from "@/lib/http";
import { enforceDbRateLimit } from "@/lib/rate-limit";
import { acceptInvitation } from "@/modules/universe/collaboration";

const input = z.strictObject({ token: z.string().min(32).max(128) });

export function POST(request: Request) {
  return accountMutation(request, async (userId) => {
    await enforceDbRateLimit({
      key: `invitation-accept:${userId}`,
      max: 15,
      windowSeconds: 600,
    });
    const { token } = input.parse(await readJson(request));
    return acceptInvitation(userId, token);
  });
}
