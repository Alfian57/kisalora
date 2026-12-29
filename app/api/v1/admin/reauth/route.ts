import { NextResponse } from "next/server";
import { z } from "zod";
import {
  ADMIN_REAUTH_COOKIE_NAME,
  isAdminReauthActive,
  verifyAndIssueAdminReauth,
} from "@/lib/auth/admin-reauth";
import { requireApiAdminAccount } from "@/lib/auth/session";
import { apiResponse, readJson, requireSameOrigin } from "@/lib/http";
import { assertWritesEnabled } from "@/lib/maintenance";
import { enforceDbRateLimit } from "@/lib/rate-limit";

const reauthBodySchema = z.strictObject({
  password: z.string().min(1).max(256).optional(),
});

export function GET() {
  return apiResponse(async () => {
    await requireApiAdminAccount();
    return isAdminReauthActive();
  });
}

export async function POST(request: Request) {
  let issued: { cookieValue: string; secure: boolean; maxAge: number } | null = null;

  const response = await apiResponse(async () => {
    requireSameOrigin(request);
    await assertWritesEnabled();
    const admin = await requireApiAdminAccount();

    await enforceDbRateLimit({
      key: `admin:reauth:${admin.id}`,
      max: 10,
      windowSeconds: 600,
    });

    const body = reauthBodySchema.parse(await readJson(request, 4096));
    issued = await verifyAndIssueAdminReauth(body.password);
    return {
      verified: true,
      ttlSeconds: issued.maxAge,
    };
  });

  if (issued && response.ok) {
    const token = issued as { cookieValue: string; secure: boolean; maxAge: number };
    const authenticatedResponse = new NextResponse(response.body, { status: response.status, headers: response.headers });
    authenticatedResponse.cookies.set(ADMIN_REAUTH_COOKIE_NAME, token.cookieValue, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: token.maxAge,
      secure: token.secure,
    });
    return authenticatedResponse;
  }

  return response;
}
