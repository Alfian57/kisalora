import { getAuth } from "@/lib/auth/server";
import { handleCredentialAuth } from "@/lib/auth/verification-flow";

export function GET(request: Request) {
  return getAuth().handler(request);
}

export const POST = handleCredentialAuth;
