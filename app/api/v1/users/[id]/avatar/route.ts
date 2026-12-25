import { z } from "zod";
import { getDatabase } from "@/db/client";
import { getAccount } from "@/lib/auth/session";
import { apiResponse } from "@/lib/http";
import { serveUserAvatar } from "@/modules/asset/avatar";

export async function GET(
  _request: Request,
  context: RouteContext<"/api/v1/users/[id]/avatar">,
) {
  try {
    const targetId = z.uuid().parse((await context.params).id);
    const viewer = await getAccount();
    return await serveUserAvatar(
      getDatabase(),
      viewer && !viewer.mustChangePassword ? { id: viewer.id, role: viewer.role } : null,
      targetId,
    );
  } catch (error) {
    return apiResponse(() => {
      throw error;
    });
  }
}
