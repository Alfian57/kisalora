import { describe, expect, it } from "vitest";
import {
  formatAppDate,
  formatAppDateKey,
  formatAppDateTime,
  formatAppTime,
  jakartaParts,
  jakartaStartOfDay,
  jakartaStartOfMonth,
  makeJakartaDate,
  parseJakartaDateTime,
  toJakartaDateTimeLocalValue,
} from "@/lib/time/jakarta";

describe("Asia/Jakarta time helpers (TEST-P1-12)", () => {
  it("formats dates, times, and date keys strictly in UTC+7", () => {
    const utc = new Date("2026-12-31T18:30:45.000Z"); // 2027-01-01 01:30:45 WIB
    expect(formatAppDateKey(utc)).toBe("2027-01-01");
    expect(formatAppDate(utc, "en")).toContain("2027");
    expect(formatAppDate(utc, "id", { includeOffset: true })).toContain("UTC+7");
    expect(formatAppTime(utc, "en", { showSeconds: true })).toBe("01:30:45 (UTC+7)");
    expect(formatAppTime(utc, "en", { includeOffset: false })).toBe("01:30");
    expect(formatAppDateTime(utc, "en", { showSeconds: true })).toContain("01:30:45 (UTC+7)");
    expect(formatAppDateTime(utc, "id", { includeOffset: false })).not.toContain("UTC+7");
  });

  it("returns placeholder or empty string for invalid/missing inputs", () => {
    expect(formatAppDate(null)).toBe("—");
    expect(formatAppTime(undefined)).toBe("—");
    expect(formatAppDateTime("not-a-date")).toBe("—");
    expect(formatAppDateKey("not-a-date")).toBe("");
    expect(toJakartaDateTimeLocalValue(null)).toBe("");
    expect(toJakartaDateTimeLocalValue("bad")).toBe("");
  });

  it("computes start of day and month boundaries in Asia/Jakarta", () => {
    const utcLate = new Date("2026-02-28T17:15:00.000Z"); // 2026-03-01 00:15 WIB
    expect(jakartaParts(utcLate)).toEqual({
      year: 2026,
      month: 3,
      day: 1,
      dayOfWeek: 0,
      hour: 0,
      minute: 15,
      second: 0,
    });
    expect(jakartaStartOfDay(utcLate).toISOString()).toBe("2026-02-28T17:00:00.000Z");
    expect(jakartaStartOfMonth(utcLate).toISOString()).toBe("2026-02-28T17:00:00.000Z");
  });

  it("parses explicit offsets vs bare local Jakarta strings and rejects invalid values", () => {
    expect(parseJakartaDateTime("")).toBeNull();
    expect(parseJakartaDateTime("   ")).toBeNull();
    expect(parseJakartaDateTime("2026-13-01T10:00")).toBeNull();
    expect(parseJakartaDateTime("2026-01-32T10:00")).toBeNull();
    expect(parseJakartaDateTime("2026-01-10T25:00")).toBeNull();
    expect(parseJakartaDateTime("2026-01-10T10:60")).toBeNull();
    expect(parseJakartaDateTime("2026-01-10T10:00:60")).toBeNull();
    expect(parseJakartaDateTime("2026-02-30T10:00")).toBeNull();
    expect(parseJakartaDateTime("2026-04-31T00:00")).toBeNull();
    expect(parseJakartaDateTime("2026-02-29T12:00")).toBeNull();
    expect(parseJakartaDateTime("2024-02-29T12:00")?.toISOString()).toBe("2024-02-29T05:00:00.000Z");

    // Bare datetime-local is interpreted strictly as UTC+7
    expect(parseJakartaDateTime("2026-12-31T07:00")?.toISOString()).toBe("2026-12-31T00:00:00.000Z");
    expect(parseJakartaDateTime("2026-12-31 07:30:15")?.toISOString()).toBe("2026-12-31T00:30:15.000Z");

    // Explicit timezone offset is respected verbatim
    expect(parseJakartaDateTime("2026-12-31T07:00:00Z")?.toISOString()).toBe("2026-12-31T07:00:00.000Z");
    expect(parseJakartaDateTime("2026-12-31T07:00:00+02:00")?.toISOString()).toBe("2026-12-31T05:00:00.000Z");

    // Leap day round-trip
    const leap = makeJakartaDate(2028, 2, 29, 9, 5, 0);
    expect(toJakartaDateTimeLocalValue(leap)).toBe("2028-02-29T09:05");
    expect(parseJakartaDateTime("2028-02-29T09:05")?.toISOString()).toBe(leap.toISOString());
  });
});
