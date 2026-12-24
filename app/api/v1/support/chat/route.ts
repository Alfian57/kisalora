import { getAccount } from "@/lib/auth/session";
import { apiResponse, readJson, requireSameOrigin } from "@/lib/http";
import { handleSupportChat, supportChatInputSchema } from "@/modules/support/chat-service";

export function POST(request: Request) {
  return apiResponse(async () => {
    requireSameOrigin(request);
    const body = await readJson(request, 12_288);
    const input = supportChatInputSchema.parse(body);
    const account = await getAccount();
    const clientIp = request.headers.get("x-real-ip") ?? request.headers.get("x-forwarded-for")?.split(",")[0] ?? null;
    return handleSupportChat({
      input,
      userId: account?.id ?? null,
      clientIp,
    });
  });
}
