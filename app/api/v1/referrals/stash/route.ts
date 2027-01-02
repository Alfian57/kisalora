import { NextResponse } from "next/server";
import { z } from "zod";
import { apiResponse, readJson, requireSameOrigin } from "@/lib/http";
import { enforceDbRateLimit } from "@/lib/rate-limit";
import { resolveClientIp } from "@/lib/net/client-ip";
import {
  encodeReferralCookie,
  REFERRAL_COOKIE_MAX_AGE_SECONDS,
  REFERRAL_COOKIE_NAME,
} from "@/modules/referral/cookie";

const stashSchema = z.strictObject({
  code: z.string().trim().max(32),
});

export async function POST(request: Request) {
  let encoded: string | null = null;
  const response = await apiResponse(async () => {
    requireSameOrigin(request);
    const ip = resolveClientIp(request.headers) ?? "unknown";
    await enforceDbRateLimit({
      key: `ref-stash:${ip}`,
      max: 20,
      windowSeconds: 300,
    });
    const { code } = stashSchema.parse(await readJson(request, 2048));
    encoded = code ? encodeReferralCookie(code) : null;
    return { stashed: Boolean(encoded) };
  });

  if (response.ok && encoded) {
    const nextRes = NextResponse.json(await response.json(), {
      status: response.status,
      headers: { "Cache-Control": "private, no-store" },
    });
    nextRes.cookies.set(REFERRAL_COOKIE_NAME, encoded, {
      httpOnly: true,
      maxAge: REFERRAL_COOKIE_MAX_AGE_SECONDS,
      path: "/",
      sameSite: "lax",
      secure: (process.env.APP_URL ?? "").startsWith("https:"),
    });
    return nextRes;
  }
  return response;
}
