import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDatabase } from "@/db/client";
import { user } from "@/db/schema";
import { getAccount } from "@/lib/auth/session";
import { getAuth } from "@/lib/auth/server";
import { ApiError, apiResponse, readJson, requireSameOrigin } from "@/lib/http";
import { assertWritesEnabled } from "@/lib/maintenance";

const passwordChange = z.strictObject({
  currentPassword: z.string().min(1).max(128),
  newPassword: z.string().min(12).max(128),
}).refine((value) => value.currentPassword !== value.newPassword);

export function POST(request: Request) {
  let authResponse: Response | undefined;
  return apiResponse(async () => {
    requireSameOrigin(request);
    await assertWritesEnabled();
    const account = await getAccount();
    if (!account) {
      throw new ApiError(401, "UNAUTHENTICATED", "errors.unauthenticated");
    }

    const input = passwordChange.parse(await readJson(request));
    const authHeaders = new Headers(request.headers);
    authHeaders.delete("content-length");
    authHeaders.set("content-type", "application/json");
    const authRequest = new Request(new URL("/api/auth/change-password", request.url), {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ ...input, revokeOtherSessions: true }),
    });
    authResponse = await getAuth().handler(authRequest);
    if (!authResponse.ok) {
      if (authResponse.status >= 500) throw new Error("The password service is unavailable.");
      throw new ApiError(authResponse.status, "PASSWORD_CHANGE_FAILED", "passwordChange.failed");
    }

    const [updated] = await getDatabase().update(user).set({
      mustChangePassword: false,
      updatedAt: new Date(),
    }).where(eq(user.id, account.id)).returning({ id: user.id });
    if (!updated) throw new Error("The account could not be updated after password rotation.");

    return { changed: true };
  }).then((response) => {
    const responseHeaders = new Headers(response.headers);
    for (const cookie of authResponse?.headers.getSetCookie() ?? []) {
      responseHeaders.append("set-cookie", cookie);
    }
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers: responseHeaders,
    });
  });
}
