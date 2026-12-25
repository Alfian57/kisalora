import { isIP } from "node:net";
import { getAccount } from "@/lib/auth/session";
import { apiResponse, readJson, requireSameOrigin } from "@/lib/http";
import { assertWritesEnabled } from "@/lib/maintenance";
import {
  handleSupportChat,
  supportChatInputSchema,
} from "@/modules/support/chat-service";
import {
  SUPPORT_CHAT_COOKIE_NAME,
  archiveActiveSupportSession,
  buildSupportSessionCookieHeader,
  getActiveSupportSessionHistory,
  readCookieFromRequest,
  recordSupportChatExchange,
} from "@/modules/support/monitoring";

export function GET(request: Request) {
  return apiResponse(async () => {
    const account = await getAccount();
    const rawSessionToken = readCookieFromRequest(request, SUPPORT_CHAT_COOKIE_NAME);
    return getActiveSupportSessionHistory({
      userId: account?.id ?? null,
      rawSessionToken,
    });
  });
}

export async function POST(request: Request) {
  let pendingCookieToken: string | null = null;

  const response = await apiResponse(async () => {
    requireSameOrigin(request);
    await assertWritesEnabled();
    const body = await readJson(request, 8_192);
    const input = supportChatInputSchema.parse(body);
    const account = await getAccount();
    const rawRealIp = request.headers.get("x-real-ip")?.trim() ?? "";
    const clientIp = isIP(rawRealIp) ? rawRealIp : "loopback";
    const rawSessionToken = readCookieFromRequest(request, SUPPORT_CHAT_COOKIE_NAME);
    const latestUser = [...input.messages].reverse().find((m) => m.role === "user");

    const result = await handleSupportChat({
      input,
      userId: account?.id ?? null,
      clientIp,
    });

    if (latestUser) {
      try {
        const saved = await recordSupportChatExchange({
          userId: account?.id ?? null,
          rawSessionToken,
          clientIp,
          locale: result.detectedLocale,
          userMessage: latestUser.content,
          assistantReply: result.reply,
          sources: result.sources,
          status: result.status,
          responseMode: result.responseMode,
          modelUsed: result.modelUsed,
          latencyMs: result.latencyMs,
        });
        pendingCookieToken = saved.newSessionToken;
      } catch {
        // Do not fail user support response if audit/log persistence briefly fails
      }
    }

    return {
      reply: result.reply,
      sources: result.sources,
      mode: result.mode,
    };
  });

  if (pendingCookieToken) {
    response.headers.append("Set-Cookie", buildSupportSessionCookieHeader(pendingCookieToken));
  }
  return response;
}

export async function DELETE(request: Request) {
  const response = await apiResponse(async () => {
    requireSameOrigin(request);
    await assertWritesEnabled();
    const account = await getAccount();
    const rawSessionToken = readCookieFromRequest(request, SUPPORT_CHAT_COOKIE_NAME);
    await archiveActiveSupportSession({
      userId: account?.id ?? null,
      rawSessionToken,
    });
    return { cleared: true };
  });
  if (response.ok) {
    response.headers.append("Set-Cookie", buildSupportSessionCookieHeader("", 0));
  }
  return response;
}
