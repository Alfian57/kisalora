import { z } from "zod";
import { verifyEmailCode } from "@/lib/auth/verification-flow";
import { apiResponse, readJson, requireSameOrigin } from "@/lib/http";
import { assertWritesEnabled } from "@/lib/maintenance";

const input = z.strictObject({ otp: z.string().regex(/^\d{6}$/) });

export async function POST(request: Request) {
  let sessionCookies: string[] = [];
  const result = await apiResponse(async () => {
    requireSameOrigin(request);
    await assertWritesEnabled();
    const { otp } = input.parse(await readJson(request, 1024));
    const verification = await verifyEmailCode(otp, request);
    sessionCookies = verification.cookies;
    return { destination: verification.destination };
  });
  for (const cookie of sessionCookies) result.headers.append("Set-Cookie", cookie);
  return result;
}
