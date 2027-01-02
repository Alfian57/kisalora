import { and, asc, desc, eq, isNull, lte, sql } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "@/db/connect";
import {
  creditResetRuns,
  creditResetSchedules,
  creditResetScheduleTypes,
  user,
  type CreditResetScheduleType,
} from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { createLogger } from "@/lib/logger";
import { sendBonusCreditResetMail } from "@/lib/mail/transport";
import { jakartaParts, makeJakartaDate, parseJakartaDateTime } from "@/lib/time/jakarta";
import { findActiveAccountBan, notActivelyBanned } from "@/modules/account/ban-predicate";
import { recordConfigAudit } from "@/modules/admin/audit-writer";
import { planCodes, type PlanCode } from "@/modules/plans/catalog";
import { readEffectivePlan } from "@/modules/plans/entitlements";
import { expireAndReadCredit, grantCredit, lockVerifiedOwner } from "./ledger";

const log = createLogger("credit-reset-scheduler");
const PLAN_BUCKET_SOURCES = new Set(["WELCOME", "SUBSCRIPTION", "BONUS_RESET"]);

export const creditResetScheduleInput = z.strictObject({
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(500).default(""),
  scheduleType: z.enum(creditResetScheduleTypes).default("once"),
  runAtJakarta: z.string().trim().min(10).max(40).nullable().optional(),
  dayOfMonth: z.number().int().min(1).max(28).nullable().optional(),
  dayOfWeek: z.number().int().min(0).max(6).nullable().optional(),
  hourJakarta: z.number().int().min(0).max(23).default(0),
  minuteJakarta: z.number().int().min(0).max(59).default(0),
  targetPlanCodes: z.array(z.enum(planCodes)).nullable().optional(),
  expiryDays: z.number().int().min(1).max(365).default(30),
  sendEmailNotice: z.boolean().default(false),
  active: z.boolean().default(true),
});

export type CreditResetScheduleDraft = z.infer<typeof creditResetScheduleInput>;

export function computeNextRunAt(
  config: {
    scheduleType: CreditResetScheduleType;
    runAtJakarta?: string | null;
    dayOfMonth?: number | null;
    dayOfWeek?: number | null;
    hourJakarta: number;
    minuteJakarta: number;
  },
  after: Date = new Date(),
): Date | null {
  if (config.scheduleType === "once") {
    if (!config.runAtJakarta) return null;
    const parsed = parseJakartaDateTime(config.runAtJakarta);
    if (!parsed) throw new ApiError(400, "VALIDATION_ERROR", "errors.validation");
    return parsed;
  }

  const p = jakartaParts(after);
  if (config.scheduleType === "recurring_monthly") {
    const day = Math.min(28, Math.max(1, config.dayOfMonth ?? 1));
    let candidate = makeJakartaDate(p.year, p.month, day, config.hourJakarta, config.minuteJakarta, 0);
    if (candidate <= after) {
      const nextMonth = p.month === 12 ? 1 : p.month + 1;
      const nextYear = p.month === 12 ? p.year + 1 : p.year;
      candidate = makeJakartaDate(nextYear, nextMonth, day, config.hourJakarta, config.minuteJakarta, 0);
    }
    return candidate;
  }

  // recurring_weekly
  const targetDow = config.dayOfWeek ?? 1; // Monday default
  let deltaDays = (targetDow - p.dayOfWeek + 7) % 7;
  let candidate = new Date(makeJakartaDate(p.year, p.month, p.day, config.hourJakarta, config.minuteJakarta, 0).getTime() + deltaDays * 86_400_000);
  if (candidate <= after) {
    deltaDays += 7;
    candidate = new Date(makeJakartaDate(p.year, p.month, p.day, config.hourJakarta, config.minuteJakarta, 0).getTime() + deltaDays * 86_400_000);
  }
  return candidate;
}

export async function listCreditResetSchedules(db: Database) {
  const [schedules, recentRuns] = await Promise.all([
    db.select().from(creditResetSchedules).orderBy(desc(creditResetSchedules.createdAt)),
    db.select().from(creditResetRuns).orderBy(desc(creditResetRuns.startedAt)).limit(50),
  ]);
  const runsBySchedule = new Map<string, typeof recentRuns>();
  for (const run of recentRuns) {
    const arr = runsBySchedule.get(run.scheduleId) ?? [];
    arr.push(run);
    runsBySchedule.set(run.scheduleId, arr);
  }
  return schedules.map((s) => ({
    ...s,
    runs: (runsBySchedule.get(s.id) ?? []).slice(0, 10),
  }));
}

export async function createCreditResetSchedule(db: Database, actorId: string, raw: CreditResetScheduleDraft, now = new Date()) {
  const input = creditResetScheduleInput.parse(raw);
  const nextRunAt = input.active ? computeNextRunAt(input, now) : null;
  if (input.scheduleType === "once" && input.active && !nextRunAt) {
    throw new ApiError(400, "VALIDATION_ERROR", "errors.validation");
  }
  return db.transaction(async (tx) => {
    const [created] = await tx
      .insert(creditResetSchedules)
      .values({
        name: input.name,
        description: input.description,
        scheduleType: input.scheduleType,
        nextRunAt,
        dayOfMonth: input.scheduleType === "recurring_monthly" ? (input.dayOfMonth ?? 1) : null,
        dayOfWeek: input.scheduleType === "recurring_weekly" ? (input.dayOfWeek ?? 1) : null,
        hourJakarta: input.hourJakarta,
        minuteJakarta: input.minuteJakarta,
        targetPlanCodes: input.targetPlanCodes?.length ? input.targetPlanCodes : null,
        expiryDays: input.expiryDays,
        sendEmailNotice: input.sendEmailNotice,
        active: input.active,
        createdBy: actorId,
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    await recordConfigAudit(tx, {
      actorUserId: actorId,
      action: "credit_reset_schedule.created",
      entityType: "credit_reset_schedule",
      entityId: created!.id,
      summary: `Created credit reset schedule "${created!.name}"`,
      after: {
        scheduleType: created!.scheduleType,
        nextRunAt: created!.nextRunAt?.toISOString() ?? null,
        targetPlanCodes: created!.targetPlanCodes?.join(",") ?? "all",
      },
    });
    return created!;
  });
}

export async function updateCreditResetSchedule(
  db: Database,
  actorId: string,
  scheduleId: string,
  raw: Partial<CreditResetScheduleDraft>,
  now = new Date(),
) {
  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(creditResetSchedules)
      .where(eq(creditResetSchedules.id, scheduleId))
      .for("update");
    if (!existing) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
    const merged = creditResetScheduleInput.parse({
      name: raw.name ?? existing.name,
      description: raw.description ?? existing.description,
      scheduleType: raw.scheduleType ?? existing.scheduleType,
      runAtJakarta: raw.runAtJakarta !== undefined ? raw.runAtJakarta : existing.nextRunAt?.toISOString() ?? null,
      dayOfMonth: raw.dayOfMonth !== undefined ? raw.dayOfMonth : existing.dayOfMonth,
      dayOfWeek: raw.dayOfWeek !== undefined ? raw.dayOfWeek : existing.dayOfWeek,
      hourJakarta: raw.hourJakarta ?? existing.hourJakarta,
      minuteJakarta: raw.minuteJakarta ?? existing.minuteJakarta,
      targetPlanCodes: raw.targetPlanCodes !== undefined ? raw.targetPlanCodes : (existing.targetPlanCodes as PlanCode[] | null),
      expiryDays: raw.expiryDays ?? existing.expiryDays,
      sendEmailNotice: raw.sendEmailNotice ?? existing.sendEmailNotice,
      active: raw.active ?? existing.active,
    });
    const nextRunAt = merged.active ? computeNextRunAt(merged, now) : null;
    if (merged.scheduleType === "once" && merged.active && !nextRunAt) {
      throw new ApiError(400, "VALIDATION_ERROR", "errors.validation");
    }
    const [updated] = await tx
      .update(creditResetSchedules)
      .set({
        name: merged.name,
        description: merged.description,
        scheduleType: merged.scheduleType,
        nextRunAt,
        dayOfMonth: merged.scheduleType === "recurring_monthly" ? (merged.dayOfMonth ?? 1) : null,
        dayOfWeek: merged.scheduleType === "recurring_weekly" ? (merged.dayOfWeek ?? 1) : null,
        hourJakarta: merged.hourJakarta,
        minuteJakarta: merged.minuteJakarta,
        targetPlanCodes: merged.targetPlanCodes?.length ? merged.targetPlanCodes : null,
        expiryDays: merged.expiryDays,
        sendEmailNotice: merged.sendEmailNotice,
        active: merged.active,
        updatedAt: now,
      })
      .where(eq(creditResetSchedules.id, scheduleId))
      .returning();
    await recordConfigAudit(tx, {
      actorUserId: actorId,
      action: "credit_reset_schedule.updated",
      entityType: "credit_reset_schedule",
      entityId: scheduleId,
      summary: `Updated credit reset schedule "${updated!.name}"`,
      after: { active: updated!.active, nextRunAt: updated!.nextRunAt?.toISOString() ?? null },
    });
    return updated!;
  });
}

export async function deleteCreditResetSchedule(db: Database, actorId: string, scheduleId: string) {
  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select({ id: creditResetSchedules.id, name: creditResetSchedules.name })
      .from(creditResetSchedules)
      .where(eq(creditResetSchedules.id, scheduleId))
      .limit(1);
    if (!existing) throw new ApiError(404, "NOT_FOUND", "errors.notFound");
    await tx.delete(creditResetSchedules).where(eq(creditResetSchedules.id, scheduleId));
    await recordConfigAudit(tx, {
      actorUserId: actorId,
      action: "credit_reset_schedule.deleted",
      entityType: "credit_reset_schedule",
      entityId: scheduleId,
      summary: `Deleted credit reset schedule "${existing.name}"`,
    });
    return { id: scheduleId, deleted: true as const };
  });
}

/**
 * Executes a single credit reset schedule run:
 * Replenishes every eligible verified user's plan-bucket credits (WELCOME + SUBSCRIPTION + BONUS_RESET)
 * back to 100% of their active plan's credit quota via append-only BONUS_RESET grants,
 * while NEVER touching or reducing purchased TOPUP / REFERRAL credits!
 */
export async function executeCreditResetSchedule(
  db: Database,
  scheduleId: string,
  options?: { triggeredBy?: string | null; runKeyOverride?: string; now?: Date },
) {
  const now = options?.now ?? new Date();
  const [schedule] = await db
    .select()
    .from(creditResetSchedules)
    .where(eq(creditResetSchedules.id, scheduleId))
    .limit(1);
  if (!schedule) throw new ApiError(404, "NOT_FOUND", "errors.notFound");

  const baseRunKey = options?.runKeyOverride
    ?? `sched:${schedule.id}:${schedule.nextRunAt ? schedule.nextRunAt.toISOString() : now.toISOString()}`;

  let existingFailedRun = false;
  let runKey = baseRunKey;
  if (!options?.runKeyOverride) {
    const [prior] = await db
      .select({ id: creditResetRuns.id, status: creditResetRuns.status })
      .from(creditResetRuns)
      .where(eq(creditResetRuns.runKey, baseRunKey))
      .limit(1);
    if (prior && prior.status === "FAILED") {
      existingFailedRun = true;
      runKey = `${baseRunKey}:retry:${now.getTime()}`;
    }
  }

  const [createdRun] = await db
    .insert(creditResetRuns)
    .values({
      scheduleId: schedule.id,
      runKey,
      triggeredBy: options?.triggeredBy ?? null,
      status: "RUNNING",
      startedAt: now,
    })
    .onConflictDoNothing({ target: creditResetRuns.runKey })
    .returning();

  if (!createdRun) {
    const [existingRun] = await db
      .select()
      .from(creditResetRuns)
      .where(eq(creditResetRuns.runKey, runKey))
      .limit(1);
    return { duplicate: true as const, run: existingRun! };
  }

  const targetPlans = schedule.targetPlanCodes?.length ? new Set(schedule.targetPlanCodes) : null;
  const expiresAt = new Date(now.getTime() + schedule.expiryDays * 86_400_000);
  const breakdown: Record<string, { users: number; credits: number }> = {};
  let eligibleUsers = 0;
  let replenishedUsers = 0;
  let totalCreditsGranted = 0;
  let failedUsers = 0;

  try {
    const verifiedUsers = await db
      .select({ id: user.id, email: user.email, name: user.name, locale: user.locale })
      .from(user)
      .where(and(
        eq(user.emailVerified, true),
        eq(user.role, "user"),
        isNull(user.deletedAt),
        notActivelyBanned(user.id, now),
      ))
      .orderBy(asc(user.createdAt));

    for (const account of verifiedUsers) {
      let outcome: { eligible: boolean; planCode: PlanCode; granted: number };
      try {
        outcome = await db.transaction(async (tx) => {
          await lockVerifiedOwner(tx, account.id);
          if (await findActiveAccountBan(tx, account.id, now)) {
            return { eligible: false as const, planCode: "explorer" as PlanCode, granted: 0 };
          }
          const effective = await readEffectivePlan(tx, account.id, now);
          if (targetPlans && !targetPlans.has(effective.code)) {
            return { eligible: false as const, planCode: effective.code, granted: 0 };
          }
          const balances = await expireAndReadCredit(tx, account.id, now);
          // Compute ONLY the user's plan-bucket available balance (TOPUP/REFERRAL stay untouched!)
          const planBucketAvailable = balances.grants
            .filter((g) => PLAN_BUCKET_SOURCES.has(g.source))
            .reduce((sum, g) => sum + g.available, 0);
          const planQuota = effective.limits.credits;
          const delta = Math.max(0, planQuota - planBucketAvailable);
          if (delta > 0) {
            await grantCredit(
              tx,
              account.id,
              "BONUS_RESET",
              `credit-reset:${createdRun.id}:${account.id}`,
              delta,
              expiresAt,
            );
          }
          return { eligible: true as const, planCode: effective.code, granted: delta };
        });
      } catch (userError) {
        failedUsers += 1;
        log.warn("Skipped user during credit reset schedule", {
          scheduleId: schedule.id,
          runId: createdRun.id,
          userId: account.id,
          error: userError instanceof Error ? userError.message.slice(0, 200) : String(userError).slice(0, 200),
        });
        continue;
      }

      if (outcome.eligible) {
        eligibleUsers += 1;
        if (outcome.granted > 0) {
          replenishedUsers += 1;
          totalCreditsGranted += outcome.granted;
          const bucket = breakdown[outcome.planCode] ?? { users: 0, credits: 0 };
          bucket.users += 1;
          bucket.credits += outcome.granted;
          breakdown[outcome.planCode] = bucket;
          if (schedule.sendEmailNotice) {
            await sendBonusCreditResetMail({
              to: account.email,
              name: account.name,
              locale: account.locale,
              planName: outcome.planCode.charAt(0).toUpperCase() + outcome.planCode.slice(1),
              creditsAdded: outcome.granted,
              expiresAt,
            }).catch((mailErr) => {
              log.warn("Failed to send bonus credit reset email", {
                scheduleId: schedule.id,
                userId: account.id,
                error: mailErr instanceof Error ? mailErr.message.slice(0, 200) : String(mailErr).slice(0, 200),
              });
            });
          }
        }
      }
    }

    const completedAt = options?.now ? now : new Date();
    const nextRunAt = schedule.scheduleType === "once"
      ? null
      : computeNextRunAt(schedule, completedAt);
    const nextActive = schedule.scheduleType === "once" ? false : schedule.active;

    const [finishedRun] = await db
      .update(creditResetRuns)
      .set({
        status: "COMPLETED",
        eligibleUsers,
        replenishedUsers,
        totalCreditsGranted,
        breakdownByPlan: breakdown,
        errorMessage: failedUsers > 0
          ? `${failedUsers} account(s) skipped due to per-user errors.`
          : (existingFailedRun ? "Recovered from previous failed run." : null),
        completedAt,
      })
      .where(eq(creditResetRuns.id, createdRun.id))
      .returning();

    await db
      .update(creditResetSchedules)
      .set({
        lastRunAt: completedAt,
        nextRunAt,
        active: nextActive,
        updatedAt: completedAt,
      })
      .where(eq(creditResetSchedules.id, schedule.id));

    return { duplicate: false as const, run: finishedRun! };
  } catch (error) {
    const failedAt = options?.now ? now : new Date();
    const message = error instanceof Error ? error.message.slice(0, 500) : String(error).slice(0, 500);
    await db
      .update(creditResetRuns)
      .set({
        status: "FAILED",
        eligibleUsers,
        replenishedUsers,
        totalCreditsGranted,
        breakdownByPlan: breakdown,
        errorMessage: message,
        completedAt: failedAt,
      })
      .where(eq(creditResetRuns.id, createdRun.id));
    if (schedule.scheduleType !== "once") {
      const nextRetryAt = computeNextRunAt(schedule, failedAt);
      await db
        .update(creditResetSchedules)
        .set({ nextRunAt: nextRetryAt, updatedAt: failedAt })
        .where(eq(creditResetSchedules.id, schedule.id))
        .catch(() => undefined);
    }
    throw error;
  }
}

type PoolLikeClient = {
  query: (text: string) => Promise<{ rows?: Array<{ acquired?: boolean }> }>;
  release: (err?: Error | boolean) => void;
};

type PoolLikeDb = {
  $client?: {
    connect?: () => Promise<PoolLikeClient>;
  };
};

async function runDueSchedulesLocked(db: Database, now: Date): Promise<number> {
  const due = await db
    .select({ id: creditResetSchedules.id, nextRunAt: creditResetSchedules.nextRunAt })
    .from(creditResetSchedules)
    .where(and(eq(creditResetSchedules.active, true), lte(creditResetSchedules.nextRunAt, now)))
    .orderBy(asc(creditResetSchedules.nextRunAt))
    .limit(10);

  let executed = 0;
  for (const sched of due) {
    try {
      await executeCreditResetSchedule(db, sched.id, { now });
      executed += 1;
    } catch (err) {
      log.error("Scheduled credit reset failed", {
        scheduleId: sched.id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return executed;
}

export async function processDueCreditResetSchedules(db: Database, now = new Date()): Promise<number> {
  const pool = (db as unknown as PoolLikeDb).$client;
  if (typeof pool?.connect === "function") {
    const lockClient = await pool.connect();
    let acquired = false;
    let destroyClient = false;
    try {
      const lockRes = await lockClient.query("SELECT pg_try_advisory_lock(781234912) AS acquired");
      acquired = Boolean(lockRes.rows?.[0]?.acquired);
      if (!acquired) return 0;
      return await runDueSchedulesLocked(db, now);
    } finally {
      if (acquired) {
        try {
          await lockClient.query("SELECT pg_advisory_unlock(781234912)");
        } catch {
          destroyClient = true;
        }
      }
      lockClient.release(destroyClient);
    }
  }

  // Fallback for mocked databases without a pool.connect() handle
  const lockRow = await db.execute(sql`SELECT pg_try_advisory_lock(781234912) AS acquired`);
  const acquired = Boolean((lockRow.rows?.[0] as { acquired?: boolean } | undefined)?.acquired);
  if (!acquired) return 0;

  try {
    return await runDueSchedulesLocked(db, now);
  } finally {
    await db.execute(sql`SELECT pg_advisory_unlock(781234912)`).catch(() => undefined);
  }
}
