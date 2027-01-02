export const APP_TIMEZONE = "Asia/Jakarta" as const;
export const APP_UTC_OFFSET_LABEL = "UTC+7" as const;
export const APP_UTC_OFFSET_HOURS = 7;
export const APP_UTC_OFFSET_MS = APP_UTC_OFFSET_HOURS * 60 * 60 * 1000;

function toValidDate(value: Date | string | number | null | undefined): Date | null {
  if (value === null || value === undefined) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function intlLocale(locale?: string): string {
  return locale?.toLowerCase().startsWith("id") ? "id-ID" : "en-US";
}

export function formatAppDateTime(
  value: Date | string | number | null | undefined,
  locale?: string,
  options?: { showSeconds?: boolean; includeOffset?: boolean },
): string {
  const date = toValidDate(value);
  if (!date) return "—";
  const formatted = new Intl.DateTimeFormat(intlLocale(locale), {
    timeZone: APP_TIMEZONE,
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    ...(options?.showSeconds ? { second: "2-digit" } : {}),
    hour12: false,
  }).format(date);
  return options?.includeOffset === false ? formatted : `${formatted} (${APP_UTC_OFFSET_LABEL})`;
}

export function formatAppDate(
  value: Date | string | number | null | undefined,
  locale?: string,
  options?: { includeOffset?: boolean },
): string {
  const date = toValidDate(value);
  if (!date) return "—";
  const formatted = new Intl.DateTimeFormat(intlLocale(locale), {
    timeZone: APP_TIMEZONE,
    year: "numeric",
    month: "short",
    day: "2-digit",
  }).format(date);
  return options?.includeOffset ? `${formatted} (${APP_UTC_OFFSET_LABEL})` : formatted;
}

export function formatAppTime(
  value: Date | string | number | null | undefined,
  locale?: string,
  options?: { showSeconds?: boolean; includeOffset?: boolean },
): string {
  const date = toValidDate(value);
  if (!date) return "—";
  const formatted = new Intl.DateTimeFormat(intlLocale(locale), {
    timeZone: APP_TIMEZONE,
    hour: "2-digit",
    minute: "2-digit",
    ...(options?.showSeconds ? { second: "2-digit" } : {}),
    hour12: false,
  }).format(date);
  return options?.includeOffset === false ? formatted : `${formatted} (${APP_UTC_OFFSET_LABEL})`;
}

export function formatAppDateKey(value: Date | string | number): string {
  const date = toValidDate(value);
  if (!date) return "";
  const shifted = new Date(date.getTime() + APP_UTC_OFFSET_MS);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const d = String(shifted.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function jakartaParts(value: Date | string | number): {
  year: number;
  month: number;
  day: number;
  dayOfWeek: number;
  hour: number;
  minute: number;
  second: number;
} {
  const date = toValidDate(value) ?? new Date();
  const shifted = new Date(date.getTime() + APP_UTC_OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    dayOfWeek: shifted.getUTCDay(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
    second: shifted.getUTCSeconds(),
  };
}

export function jakartaStartOfDay(now: Date = new Date()): Date {
  const { year, month, day } = jakartaParts(now);
  return new Date(Date.UTC(year, month - 1, day, 0, 0, 0, 0) - APP_UTC_OFFSET_MS);
}

export function jakartaStartOfMonth(now: Date = new Date()): Date {
  const { year, month } = jakartaParts(now);
  return new Date(Date.UTC(year, month - 1, 1, 0, 0, 0, 0) - APP_UTC_OFFSET_MS);
}

export function makeJakartaDate(
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
  second = 0,
): Date {
  return new Date(Date.UTC(year, month - 1, day, hour, minute, second, 0) - APP_UTC_OFFSET_MS);
}

/**
 * Parses a datetime-local string (e.g. "2026-12-31T00:00") or ISO string.
 * Bare strings without an offset are interpreted strictly as Asia/Jakarta (UTC+7).
 */
export function parseJakartaDateTime(input: string): Date | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  if (/[zZ]|[+-]\d{2}:?\d{2}$/.test(trimmed)) {
    return toValidDate(trimmed);
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(trimmed);
  if (!match) return toValidDate(trimmed);
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = match[4] ? Number(match[4]) : 0;
  const minute = match[5] ? Number(match[5]) : 0;
  const second = match[6] ? Number(match[6]) : 0;
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) {
    return null;
  }
  const date = makeJakartaDate(year, month, day, hour, minute, second);
  const check = jakartaParts(date);
  if (
    check.year !== year
    || check.month !== month
    || check.day !== day
    || check.hour !== hour
    || check.minute !== minute
    || check.second !== second
  ) {
    return null;
  }
  return date;
}

export function toJakartaDateTimeLocalValue(value: Date | string | number | null | undefined): string {
  const date = toValidDate(value);
  if (!date) return "";
  const p = jakartaParts(date);
  return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}T${String(p.hour).padStart(2, "0")}:${String(p.minute).padStart(2, "0")}`;
}
