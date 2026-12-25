import { ApiError } from "@/lib/api-error";
import { getAuth } from "@/lib/auth/server";
import { handleCredentialAuth } from "@/lib/auth/verification-flow";
import { assertWritesEnabled } from "@/lib/maintenance";

function maintenanceResponse(error: ApiError) {
  const headers: Record<string, string> = { "Cache-Control": "private, no-store" };
  if (error.retryAfter) headers["Retry-After"] = String(error.retryAfter);
  return Response.json(
    { error: { code: error.code, messageKey: error.messageKey } },
    { status: error.status, headers },
  );
}

export async function GET(request: Request) {
  if (new URL(request.url).pathname.startsWith("/api/auth/callback/")) {
    try {
      await assertWritesEnabled();
    } catch (error) {
      if (error instanceof ApiError) return maintenanceResponse(error);
      throw error;
    }
  }
  return getAuth().handler(request);
}

export async function POST(request: Request) {
  try {
    await assertWritesEnabled();
  } catch (error) {
    if (error instanceof ApiError) return maintenanceResponse(error);
    throw error;
  }
  return handleCredentialAuth(request);
}
