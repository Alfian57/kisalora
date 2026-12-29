import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api-error";
import { computeNextRunAt } from "@/modules/credit/reset-scheduler";

describe("computeNextRunAt (TEST-P0-9 unit)", () => {
  it("handles one-time schedules and rejects invalid runAtJakarta", () => {
    expect(computeNextRunAt({ scheduleType: "once", runAtJakarta: null, hourJakarta: 0, minuteJakarta: 0 })).toBeNull();
    expect(computeNextRunAt({ scheduleType: "once", runAtJakarta: "2026-06-15T07:00", hourJakarta: 0, minuteJakarta: 0 })?.toISOString())
      .toBe("2026-06-15T00:00:00.000Z");
    expect(() => computeNextRunAt({ scheduleType: "once", runAtJakarta: "not-a-date", hourJakarta: 0, minuteJakarta: 0 }))
      .toThrow(ApiError);
  });

  it("computes recurring monthly runs across year rollover and clamps day <= 28", () => {
    // 2026-12-28 01:00 WIB (2026-12-27T18:00:00Z) -> already past 00:30 WIB on the 28th, rolls to Jan 2027
    const after = new Date("2026-12-27T18:00:00.000Z");
    const next = computeNextRunAt({
      scheduleType: "recurring_monthly",
      dayOfMonth: 31,
      hourJakarta: 0,
      minuteJakarta: 30,
    }, after);
    expect(next?.toISOString()).toBe("2027-01-27T17:30:00.000Z");

    // Earlier on same day stays in current month
    const before = new Date("2026-02-01T16:59:00.000Z"); // 2026-02-01 23:59 WIB
    const feb = computeNextRunAt({
      scheduleType: "recurring_monthly",
      dayOfMonth: 28,
      hourJakarta: 8,
      minuteJakarta: 0,
    }, before);
    expect(feb?.toISOString()).toBe("2026-02-28T01:00:00.000Z");

    // Exact match advances to next month (strictly future)
    const exact = new Date("2026-02-28T01:00:00.000Z");
    const march = computeNextRunAt({
      scheduleType: "recurring_monthly",
      dayOfMonth: 28,
      hourJakarta: 8,
      minuteJakarta: 0,
    }, exact);
    expect(march?.toISOString()).toBe("2026-03-28T01:00:00.000Z");
  });

  it("computes recurring weekly runs across Jakarta day boundaries", () => {
    // 2026-06-01 01:00 WIB (Monday, dayOfWeek=1) -> 2026-05-31T18:00:00Z
    const mondayEarly = new Date("2026-05-31T18:00:00.000Z");
    expect(computeNextRunAt({
      scheduleType: "recurring_weekly",
      dayOfWeek: 1,
      hourJakarta: 9,
      minuteJakarta: 0,
    }, mondayEarly)?.toISOString()).toBe("2026-06-01T02:00:00.000Z");

    // Exact time rolls forward 7 days
    const mondayExact = new Date("2026-06-01T02:00:00.000Z");
    expect(computeNextRunAt({
      scheduleType: "recurring_weekly",
      dayOfWeek: 1,
      hourJakarta: 9,
      minuteJakarta: 0,
    }, mondayExact)?.toISOString()).toBe("2026-06-08T02:00:00.000Z");

    // Default dayOfWeek is Monday (1)
    const wednesday = new Date("2026-06-03T02:00:00.000Z"); // Wed 09:00 WIB
    expect(computeNextRunAt({
      scheduleType: "recurring_weekly",
      hourJakarta: 9,
      minuteJakarta: 0,
    }, wednesday)?.toISOString()).toBe("2026-06-08T02:00:00.000Z");
  });
});
