import { getLogLevel } from "./config";

export type LogLevel = "debug" | "info" | "warn" | "error" | "silent";

const levelWeight: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
  silent: 100,
};

const SENSITIVE_KEY_PATTERN =
  /(pass(word|phrase)?|secret|token|authorization|cookie|api[-_]?key|xi[-_]?api[-_]?key|webhook[-_]?key|signature|credit[-_]?card|cvv|prompt|script|text|email|private[-_]?key|encrypted[-_]?key|credential[-_]?json|service[-_]?account)/i;

const SECRET_VALUE_PATTERNS: ReadonlyArray<RegExp> = [
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
  /whsec_[A-Za-z0-9+/=_-]{8,}/g,
  /ksl_[A-Za-z0-9_-]{8,}/g,
  /sk-or-v1-[A-Za-z0-9_-]{12,}/gi,
  /sk-ant-[A-Za-z0-9_-]{12,}/gi,
  /sk-proj-[A-Za-z0-9_-]{12,}/gi,
  /sk-[A-Za-z0-9_-]{16,}/g,
  /sk_[A-Za-z0-9]{16,}/g,
  /AIza[0-9A-Za-z_-]{20,}/g,
  /AKIA[0-9A-Z]{16}/g,
  /Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,
  /([?&]key=)[A-Za-z0-9._~+/=-]{8,}/gi,
  /(sk|pk|dodo)_(live|test)_[A-Za-z0-9_-]{8,}/gi,
  /postgres(?:ql)?:\/\/[^\s"'<>]+/gi,
  /rediss?:\/\/[^\s"'<>]+/gi,
  /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi,
];

function scrubString(value: string): string {
  let out = value;
  for (const pattern of SECRET_VALUE_PATTERNS) {
    out = out.replace(pattern, "[REDACTED]");
  }
  return out.length > 500 ? `${out.slice(0, 500)}…` : out;
}

export function redactLogValue(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value;
  if (depth > 4) return "[TRUNCATED]";
  if (typeof value === "string") return scrubString(value);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (value instanceof Date) return value.toISOString();
  if (value instanceof Error) {
    const out: Record<string, unknown> = {
      name: value.name,
      message: scrubString(value.message),
    };
    if ("code" in value && typeof (value as { code?: unknown }).code === "string") {
      out.code = (value as { code: string }).code;
    }
    return out;
  }
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => redactLogValue(item, depth + 1));
  }
  if (typeof value === "object") {
    const clean: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(k)) {
        clean[k] = "[REDACTED]";
      } else {
        clean[k] = redactLogValue(v, depth + 1);
      }
    }
    return clean;
  }
  return String(value);
}

export type LoggerContext = Record<string, unknown>;

export type StructuredLogger = {
  debug(msg: string, meta?: LoggerContext): void;
  info(msg: string, meta?: LoggerContext): void;
  warn(msg: string, meta?: LoggerContext): void;
  error(msg: string, meta?: LoggerContext): void;
  child(extra: LoggerContext): StructuredLogger;
};

function emit(level: Exclude<LogLevel, "silent">, scope: string, base: LoggerContext, msg: string, meta?: LoggerContext) {
  let threshold: LogLevel = "info";
  try {
    threshold = getLogLevel();
  } catch {
    threshold = "info";
  }
  if (levelWeight[level] < levelWeight[threshold]) return;

  const entry: Record<string, unknown> = {
    ts: new Date().toISOString(),
    level,
    scope,
    msg: scrubString(msg),
    ...(redactLogValue({ ...base, ...meta }) as Record<string, unknown>),
  };
  const line = JSON.stringify(entry);
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}

export function createLogger(scope: string, base: LoggerContext = {}): StructuredLogger {
  return {
    debug: (msg, meta) => emit("debug", scope, base, msg, meta),
    info: (msg, meta) => emit("info", scope, base, msg, meta),
    warn: (msg, meta) => emit("warn", scope, base, msg, meta),
    error: (msg, meta) => emit("error", scope, base, msg, meta),
    child: (extra) => createLogger(scope, { ...base, ...extra }),
  };
}
