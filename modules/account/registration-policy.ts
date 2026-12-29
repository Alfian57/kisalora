import "server-only";
import { eq, sql } from "drizzle-orm";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { domainToASCII } from "node:url";
import { getDatabase } from "@/db/client";
import { appSettings } from "@/db/schema";
import { recordConfigAudit } from "@/modules/admin/audit-writer";
import { defaultRegistrationPolicy, registrationPolicySchema, type RegistrationPolicy } from "./registration-contracts";

const KEY = "account.registration_policy";
const POLICY_ENTITY_ID = "d6d8519c-1651-4789-b21f-cc5c8dec7c77";
let domains: Set<string> | undefined;

export function isDisposableEmail(email: string, policy: RegistrationPolicy) {
  if (!policy.blockDisposableEmails) return false;
  const domain = domainToASCII(email.slice(email.lastIndexOf("@") + 1).trim().toLowerCase().replace(/\.$/, ""));
  if (!domain) return false;
  const matches = (list: Set<string>) => {
    for (let candidate = domain; candidate.includes("."); candidate = candidate.slice(candidate.indexOf(".") + 1)) {
      if (list.has(candidate)) return true;
    }
    return false;
  };
  if (matches(new Set(policy.allowedDomains))) return false;
  domains ??= new Set(readFileSync(join(process.cwd(), "modules/account/disposable-email/domains.txt"), "utf8").split(/\r?\n/).filter(Boolean));
  return matches(domains);
}

export async function getRegistrationPolicy(): Promise<RegistrationPolicy> {
  const [row] = await getDatabase().select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, KEY));
  return row ? registrationPolicySchema.parse(row.value) : defaultRegistrationPolicy;
}

export async function updateRegistrationPolicy(actorId: string, policy: RegistrationPolicy) {
  return getDatabase().transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${KEY}, 714209))`);
    const [existing] = await tx.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, KEY)).for("update");
    const before = existing ? registrationPolicySchema.parse(existing.value) : defaultRegistrationPolicy;
    const now = new Date();
    await tx.insert(appSettings).values({ key: KEY, value: policy, updatedBy: actorId, updatedAt: now })
      .onConflictDoUpdate({ target: appSettings.key, set: { value: policy, updatedBy: actorId, updatedAt: now } });
    await recordConfigAudit(tx, { actorUserId: actorId, action: "account.registration_policy.updated", entityType: "registration_policy",
      entityId: POLICY_ENTITY_ID, before, after: policy });
    return policy;
  });
}
