import { ApiError } from "@/lib/api-error";
import { getAuth } from "@/lib/auth/server";
import { handleCredentialAuth } from "@/lib/auth/verification-flow";
import { assertWritesEnabled } from "@/lib/maintenance";

export function GET(request: Request) {
  return getAuth().handler(request);
}

export async function POST(request: Request) {
  try {
    await assertWritesEnabled();
  } catch (error) {
    if (error instanceof ApiError) {
      return Response.json(
        { error: { code: error.code, messageKey: error.messageKey } },
        { status: error.status, headers: { "Cache-Control": "private, no-store" } },
      );
    }
    throw error;
  }
  return handleCredentialAuth(request);
}
