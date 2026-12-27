import { eq, or, sql } from "drizzle-orm";
import { universes } from "@/db/schema";

export function universeAccessCondition(userId: string) {
  return or(
    eq(universes.ownerUserId, userId),
    sql`EXISTS (SELECT 1 FROM universe_members members WHERE members.universe_id = ${universes.id} AND members.user_id = ${userId})`,
    sql`(${universes.organizationId} IS NOT NULL AND EXISTS (SELECT 1 FROM organization_members om WHERE om.organization_id = ${universes.organizationId} AND om.user_id = ${userId}))`,
  );
}
