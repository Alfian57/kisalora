import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { parseAvatarId, pickRandomDefaultAvatar } from "@/modules/asset/avatar";
import { connectDatabase } from "./connect";
import { auditLogs, user } from "./schema";

const email = z.email().safeParse(process.argv[2]?.trim().toLowerCase());
if (!email.success) {
  throw new Error("Provide the email of an existing verified account.");
}

const { db, pool } = connectDatabase(1);
try {
  await db.transaction(async (tx) => {
    const [account] = await tx.select({ id: user.id, role: user.role, image: user.image }).from(user)
      .where(and(eq(user.email, email.data), eq(user.emailVerified, true))).for("update");
    if (!account) {
      throw new Error("No matching verified account exists.");
    }
    if (account.role === "admin") return;
    await tx.update(user).set({
      role: "admin",
      ...(!parseAvatarId(account.image) && { image: pickRandomDefaultAvatar("admin") }),
      updatedAt: new Date(),
    }).where(eq(user.id, account.id));
    await tx.insert(auditLogs).values({ action: "ADMIN_BOOTSTRAP", entityId: account.id });
  });
  console.log("Administrator role confirmed.");
} finally {
  await pool.end();
}
