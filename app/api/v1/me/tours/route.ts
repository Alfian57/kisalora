import { eq } from "drizzle-orm";
import { getDatabase } from "@/db/client";
import { user } from "@/db/schema";
import { accountMutation } from "@/lib/auth/api";
import { requireApiAccount } from "@/lib/auth/session";
import { apiResponse, readJson } from "@/lib/http";
import { tourUpdateInput, type UserTourState } from "@/modules/universe/tours";

export function GET() {
  return apiResponse(async () => {
    const account = await requireApiAccount();
    const [row] = await getDatabase()
      .select({ tourState: user.tourState })
      .from(user)
      .where(eq(user.id, account.id))
      .limit(1);
    return { tourState: (row?.tourState ?? {}) as UserTourState };
  });
}

export function PATCH(request: Request) {
  return accountMutation(request, async (ownerId) => {
    const input = tourUpdateInput.parse(await readJson(request));
    const db = getDatabase();
    return db.transaction(async (tx) => {
      const [row] = await tx
        .select({ tourState: user.tourState })
        .from(user)
        .where(eq(user.id, ownerId))
        .for("update");
      const current: UserTourState = { ...(row?.tourState ?? {}) };
      if (input.action === "reset") {
        delete current[input.tourId];
      } else {
        current[input.tourId] = {
          status: input.action,
          updatedAt: new Date().toISOString(),
        };
      }
      await tx
        .update(user)
        .set({ tourState: current, updatedAt: new Date() })
        .where(eq(user.id, ownerId));
      return { tourState: current };
    });
  });
}
