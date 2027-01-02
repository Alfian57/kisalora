import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/connect";
import { accountBans, creditLedger, creditResetRuns, creditResetSchedules, session, user } from "@/db/schema";
import {
  expireAndReadCredit,
  grantCredit,
  lockAccountOwner,
  reserveCredits,
  settleCredits,
  welcomeCredit,
} from "@/modules/credit/ledger";
import {
  computeNextRunAt,
  createCreditResetSchedule,
  deleteCreditResetSchedule,
  executeCreditResetSchedule,
  listCreditResetSchedules,
  processDueCreditResetSchedules,
  updateCreditResetSchedule,
} from "@/modules/credit/reset-scheduler";
import { startTestDatabase } from "./database";

const mailMocks = vi.hoisted(() => ({
  sendBonusCreditResetMail: vi.fn(async () => undefined),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/mail/transport", () => ({
  sendBonusCreditResetMail: mailMocks.sendBonusCreditResetMail,
}));

describe("credit reset scheduler CRUD, locking & resilience (TEST-P0-9, BUG-001, BUG-013)", () => {
  let setup: Awaited<ReturnType<typeof startTestDatabase>>;
  let db: Database;
  let adminId: string;
  let verifiedUserId: string;
  let unverifiedUserId: string;

  beforeAll(async () => {
    setup = await startTestDatabase();
    db = setup.db;
    const inserted = await db
      .insert(user)
      .values([
        { name: "Reset Admin", email: "reset-admin@example.test", role: "admin", emailVerified: true },
        { name: "Reset Creator", email: "reset-creator@example.test", role: "user", emailVerified: true },
        { name: "Reset Unverified", email: "reset-unverified@example.test", role: "user", emailVerified: false },
      ])
      .returning({ id: user.id });
    adminId = inserted[0]!.id;
    verifiedUserId = inserted[1]!.id;
    unverifiedUserId = inserted[2]!.id;

    // Seed small balance for verifiedUser so reset tops up the plan bucket
    await db.transaction((tx) =>
      grantCredit(
        tx,
        verifiedUserId,
        "WELCOME",
        "reset-test-welcome",
        5,
        null,
        "mock",
      ),
    );
  });

  afterAll(async () => {
    await setup?.close();
  });

  it("supports schedule CRUD (create, list, update, delete) and validates one-time nextRunAt", async () => {
    await expect(
      createCreditResetSchedule(db, adminId, {
        name: "Missing Date",
        description: "",
        scheduleType: "once",
        runAtJakarta: null,
        hourJakarta: 0,
        minuteJakarta: 0,
        expiryDays: 30,
        sendEmailNotice: false,
        active: true,
      }),
    ).rejects.toMatchObject({ status: 400 });

    const created = await createCreditResetSchedule(db, adminId, {
      name: "Monthly Bonus",
      description: "Test schedule",
      scheduleType: "recurring_monthly",
      dayOfMonth: 1,
      hourJakarta: 9,
      minuteJakarta: 0,
      targetPlanCodes: ["explorer"],
      expiryDays: 30,
      sendEmailNotice: false,
      active: true,
    });
    expect(created.targetPlanCodes).toEqual(["explorer"]);

    const list = await listCreditResetSchedules(db);
    expect(list.some((s) => s.id === created.id)).toBe(true);

    const updated = await updateCreditResetSchedule(db, adminId, created.id, {
      name: "Monthly Bonus Updated",
      active: false,
    });
    expect(updated.name).toBe("Monthly Bonus Updated");
    expect(updated.active).toBe(false);
    expect(updated.nextRunAt).toBeNull();

    await expect(updateCreditResetSchedule(db, adminId, "00000000-0000-4000-8000-000000000099", { name: "Nope" }))
      .rejects.toMatchObject({ status: 404 });

    const deleted = await deleteCreditResetSchedule(db, adminId, created.id);
    expect(deleted.deleted).toBe(true);
    await expect(deleteCreditResetSchedule(db, adminId, created.id)).rejects.toMatchObject({ status: 404 });
  });

  it("replenishes eligible users, isolates email failures, handles duplicate runKey, and advances recurring nextRunAt", async () => {
    mailMocks.sendBonusCreditResetMail.mockRejectedValueOnce(new Error("SMTP down"));

    const schedule = await createCreditResetSchedule(db, adminId, {
      name: "Due One-Time Bonus",
      description: "Immediate bonus",
      scheduleType: "once",
      runAtJakarta: "2026-01-01T07:00",
      hourJakarta: 7,
      minuteJakarta: 0,
      targetPlanCodes: ["explorer"],
      expiryDays: 14,
      sendEmailNotice: true,
      active: true,
    }, new Date("2026-01-01T00:00:00.000Z"));

    const runNow = new Date("2026-01-02T00:00:00.000Z");
    const first = await executeCreditResetSchedule(db, schedule.id, {
      triggeredBy: adminId,
      runKeyOverride: `test-run:${schedule.id}`,
      now: runNow,
    });
    expect(first.duplicate).toBe(false);
    expect(first.run.status).toBe("COMPLETED");
    expect(first.run.replenishedUsers).toBeGreaterThanOrEqual(1);

    // Unverified user must not receive credits
    const unverifiedBal = await db.transaction((tx) => expireAndReadCredit(tx, unverifiedUserId, runNow));
    expect(unverifiedBal.available).toBe(0);

    // Duplicate runKey returns existing run without double-granting
    const dup = await executeCreditResetSchedule(db, schedule.id, {
      triggeredBy: adminId,
      runKeyOverride: `test-run:${schedule.id}`,
      now: runNow,
    });
    expect(dup.duplicate).toBe(true);
    expect(dup.run.id).toBe(first.run.id);

    // Recurring schedule is picked up by processDueCreditResetSchedules using dedicated advisory lock (BUG-001)
    const recurring = await createCreditResetSchedule(db, adminId, {
      name: "Weekly Bonus",
      description: "",
      scheduleType: "recurring_weekly",
      dayOfWeek: 1,
      hourJakarta: 0,
      minuteJakarta: 0,
      targetPlanCodes: ["explorer"],
      expiryDays: 7,
      sendEmailNotice: false,
      active: true,
    }, new Date("2026-01-01T00:00:00.000Z"));
    await db
      .update(creditResetSchedules)
      .set({ nextRunAt: new Date("2026-01-02T00:00:00.000Z") })
      .where(eq(creditResetSchedules.id, recurring.id));

    const processed = await processDueCreditResetSchedules(db, new Date("2026-01-03T00:00:00.000Z"));
    expect(processed).toBeGreaterThanOrEqual(1);

    const [reloaded] = await db
      .select({ nextRunAt: creditResetSchedules.nextRunAt })
      .from(creditResetSchedules)
      .where(eq(creditResetSchedules.id, recurring.id));
    expect(reloaded?.nextRunAt && reloaded.nextRunAt.getTime() > new Date("2026-01-03T00:00:00.000Z").getTime()).toBe(true);

    const runs = await db.select().from(creditResetRuns).where(eq(creditResetRuns.scheduleId, recurring.id));
    expect(runs.length).toBeGreaterThanOrEqual(1);

    // Listing after runs exist groups run history per schedule
    const listedWithRuns = await listCreditResetSchedules(db);
    const recurringEntry = listedWithRuns.find((s) => s.id === recurring.id);
    expect(recurringEntry?.runs.length).toBeGreaterThanOrEqual(1);
  });

  it("covers computeNextRunAt edge cases, 404 execute, FAILED run retry, and advisory lock fallback", async () => {
    expect(() =>
      computeNextRunAt({
        scheduleType: "once",
        runAtJakarta: "not-a-date",
        hourJakarta: 0,
        minuteJakarta: 0,
      }),
    ).toThrow();

    // recurring_weekly where candidate today is already <= after rolls forward 7 days
    const wednesdayEvening = new Date("2026-01-07T15:00:00.000Z"); // 22:00 WIB (dayOfWeek = 3)
    const nextWed = computeNextRunAt(
      {
        scheduleType: "recurring_weekly",
        dayOfWeek: 3,
        hourJakarta: 8,
        minuteJakarta: 0,
      },
      wednesdayEvening,
    );
    expect(nextWed && nextWed.getTime() > wednesdayEvening.getTime()).toBe(true);
    expect(nextWed!.getTime() - wednesdayEvening.getTime()).toBeGreaterThan(6 * 86_400_000);

    await expect(executeCreditResetSchedule(db, "00000000-0000-4000-8000-000000000098"))
      .rejects.toMatchObject({ status: 404 });

    // Pre-seed a FAILED prior run matching default runKey so execute retries with :retry:<ts>
    const retrySched = await createCreditResetSchedule(db, adminId, {
      name: "Retry Failed Run",
      description: "",
      scheduleType: "once",
      runAtJakarta: "2026-02-01T07:00",
      hourJakarta: 7,
      minuteJakarta: 0,
      targetPlanCodes: ["explorer"],
      expiryDays: 14,
      sendEmailNotice: false,
      active: true,
    }, new Date("2026-01-10T00:00:00.000Z"));
    const baseRunKey = `sched:${retrySched.id}:${retrySched.nextRunAt!.toISOString()}`;
    await db.insert(creditResetRuns).values({
      scheduleId: retrySched.id,
      runKey: baseRunKey,
      status: "FAILED",
      errorMessage: "Simulated crash",
      startedAt: new Date("2026-02-01T00:00:00.000Z"),
    });
    const retried = await executeCreditResetSchedule(db, retrySched.id, {
      now: new Date("2026-02-01T00:05:00.000Z"),
    });
    expect(retried.duplicate).toBe(false);
    expect(retried.run.runKey).toContain(":retry:");
    expect(retried.run.errorMessage).toContain("Recovered from previous failed run");

    // Lock client returning acquired: false
    const busyPoolDb = {
      $client: {
        connect: async () => ({
          query: async () => ({ rows: [{ acquired: false }] }),
          release: () => undefined,
        }),
      },
    } as unknown as Database;
    expect(await processDueCreditResetSchedules(busyPoolDb)).toBe(0);

    // Lock client where pg_advisory_unlock throws marks client for destruction
    let destroyedFlag: Error | boolean | undefined;
    const unlockFailDb = {
      select: db.select.bind(db),
      $client: {
        connect: async () => ({
          query: async (text: string) => {
            if (text.includes("pg_advisory_unlock")) throw new Error("unlock failed");
            return { rows: [{ acquired: true }] };
          },
          release: (err?: Error | boolean) => {
            destroyedFlag = err;
          },
        }),
      },
    } as unknown as Database;
    expect(await processDueCreditResetSchedules(unlockFailDb, new Date("2020-01-01T00:00:00.000Z"))).toBe(0);
    expect(destroyedFlag).toBe(true);

    // Fallback DB without pool.connect(): acquired false and acquired true
    const fallbackBusy = {
      execute: async () => ({ rows: [{ acquired: false }] }),
    } as unknown as Database;
    expect(await processDueCreditResetSchedules(fallbackBusy)).toBe(0);

    const fallbackOk = {
      select: db.select.bind(db),
      execute: async () => ({ rows: [{ acquired: true }] }),
    } as unknown as Database;
    expect(await processDueCreditResetSchedules(fallbackOk, new Date("2020-01-01T00:00:00.000Z"))).toBe(0);
  });

  it("enforces welcome IP velocity cap, randomUUID expire retry, lockAccountOwner 404, and onlyPurchased reserve filter", async () => {
    const ipUsers = await db
      .insert(user)
      .values([
        { name: "IP User 1", email: "ip-cap-1@example.test", role: "user", emailVerified: true },
        { name: "IP User 2", email: "ip-cap-2@example.test", role: "user", emailVerified: true },
        { name: "IP User 3", email: "ip-cap-3@example.test", role: "user", emailVerified: true },
        { name: "IP User 4", email: "ip-cap-4@example.test", role: "user", emailVerified: true },
      ])
      .returning({ id: user.id });
    const now = new Date("2026-03-01T12:00:00.000Z");
    const expires = new Date("2026-03-02T12:00:00.000Z");
    for (const [idx, u] of ipUsers.entries()) {
      await db.insert(session).values({
        userId: u.id,
        token: `ip-cap-token-${idx}-${Date.now()}`,
        ipAddress: "203.0.113.42",
        expiresAt: expires,
      });
      await db.transaction((tx) => welcomeCredit(tx, u.id, 10, { now }));
    }
    const fourthBal = await db.transaction((tx) => expireAndReadCredit(tx, ipUsers[3]!.id, now));
    expect(fourthBal.available).toBe(0);

    // lockAccountOwner throws 404 on unknown user
    await expect(
      db.transaction((tx) => lockAccountOwner(tx, "00000000-0000-4000-8000-000000000097")),
    ).rejects.toMatchObject({ status: 404 });

    // onlyPurchased filter skips WELCOME credits and throws INSUFFICIENT_CREDITS
    await expect(
      db.transaction((tx) =>
        reserveCredits(tx, ipUsers[0]!.id, "00000000-0000-4000-8000-000000000096", 5, now, true, false),
      ),
    ).rejects.toMatchObject({ status: 403 });

    // settleCredits returns false when no reservation exists
    const settled = await db.transaction((tx) =>
      settleCredits(tx, ipUsers[0]!.id, "00000000-0000-4000-8000-000000000095", "RELEASE", now),
    );
    expect(settled).toBe(false);

    // expireAndReadCredit falls back to randomUUID eventKey when first two EXPIRE keys collide
    const expiryNow = new Date("2026-04-01T00:00:00.000Z");
    const grantId = await db.transaction((tx) =>
      grantCredit(
        tx,
        ipUsers[0]!.id,
        "BONUS_RESET",
        `expire-collision-${Date.now()}`,
        10,
        new Date("2026-03-31T00:00:00.000Z"),
        "mock",
      ),
    );
    expect(grantId).toBeTruthy();
    await db.insert(creditLedger).values([
      {
        ownerUserId: ipUsers[0]!.id,
        grantId: grantId!,
        eventKey: `expire:${grantId!}`,
        type: "EXPIRE",
        availableDelta: 0,
        reservedDelta: 0,
      },
      {
        ownerUserId: ipUsers[0]!.id,
        grantId: grantId!,
        eventKey: `expire:${grantId!}:10:${expiryNow.getTime()}`,
        type: "EXPIRE",
        availableDelta: 0,
        reservedDelta: 0,
      },
    ]);
    await db.transaction((tx) => expireAndReadCredit(tx, ipUsers[0]!.id, expiryNow));
    const expireRows = await db
      .select({ eventKey: creditLedger.eventKey })
      .from(creditLedger)
      .where(eq(creditLedger.grantId, grantId!));
    expect(expireRows.filter((r) => r.eventKey.startsWith(`expire:${grantId!}`)).length).toBe(3);
  });

  it("IT1-07: excludes actively banned accounts from bonus resets and rejects reactivating a completed once schedule without runAtJakarta", async () => {
    const [bannedUser] = await db
      .insert(user)
      .values({ name: "Banned Reset User", email: "reset-banned@example.test", role: "user", emailVerified: true })
      .returning({ id: user.id });
    const runNow = new Date("2026-05-01T00:00:00.000Z");
    await db.insert(accountBans).values({
      userId: bannedUser!.id,
      reason: "Banned before reset",
      createdAt: new Date("2026-04-30T00:00:00.000Z"),
      expiresAt: null,
    });

    mailMocks.sendBonusCreditResetMail.mockClear();
    const sched = await createCreditResetSchedule(db, adminId, {
      name: "Banned Exclusion Check",
      description: "",
      scheduleType: "once",
      runAtJakarta: "2026-05-01T07:00",
      hourJakarta: 7,
      minuteJakarta: 0,
      targetPlanCodes: ["explorer"],
      expiryDays: 14,
      sendEmailNotice: true,
      active: true,
    }, new Date("2026-04-29T00:00:00.000Z"));

    const executed = await executeCreditResetSchedule(db, sched.id, { now: runNow });
    expect(executed.run.completedAt?.toISOString()).toBe(runNow.toISOString());

    const bannedBal = await db.transaction((tx) => expireAndReadCredit(tx, bannedUser!.id, runNow));
    expect(bannedBal.available).toBe(0);
    expect(mailMocks.sendBonusCreditResetMail).not.toHaveBeenCalledWith(
      expect.objectContaining({ to: "reset-banned@example.test" }),
    );

    // Completed once schedule has nextRunAt === null; reactivating without runAtJakarta must return 400
    await expect(
      updateCreditResetSchedule(db, adminId, sched.id, { active: true }),
    ).rejects.toMatchObject({ status: 400 });
  });
});
