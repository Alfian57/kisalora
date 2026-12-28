import "server-only";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { eq } from "drizzle-orm";
import { hasLocale } from "next-intl";
import { createTransport, type Transporter } from "nodemailer";
import { getDatabase } from "@/db/client";
import { user as authUser } from "@/db/schema";
import { routing } from "@/i18n/routing";
import { getAuthConfig, getScratchDir, getStorageBackend, getStorageRoot } from "@/lib/config";
import { createLogger } from "@/lib/logger";
import {
  buildBonusCreditResetEmail,
  buildPasswordResetEmail,
  buildVerifyOtpEmail,
  type MailLocale,
} from "@/lib/mail/templates";

const log = createLogger("mail");

type MailKind = "verify" | "reset";
type Settings = ReturnType<typeof getAuthConfig>;
type SmtpConfig = Extract<Settings["mail"], { transport: "smtp" }>;

let cachedPoolKey = "";
let cachedTransporter: Transporter | null = null;

function getPooledTransporter(mail: SmtpConfig): Transporter {
  const secure = mail.secure ?? mail.port === 465;
  const key = `${mail.host}:${mail.port}:${secure}:${mail.user ?? ""}:${mail.requireTls ?? ""}`;
  if (cachedTransporter && cachedPoolKey === key) return cachedTransporter;

  const transportOptions: Parameters<typeof createTransport>[0] = {
    pool: true,
    maxConnections: 5,
    maxMessages: 100,
    host: mail.host,
    port: mail.port,
    secure,
    connectionTimeout: 4000,
    greetingTimeout: 4000,
    socketTimeout: 8000,
    disableFileAccess: true,
    disableUrlAccess: true,
  };
  if (mail.user && mail.pass) {
    transportOptions.auth = {
      user: mail.user,
      pass: mail.pass,
    };
    if (!secure && mail.requireTls !== false) {
      transportOptions.requireTLS = true;
    }
  }
  if (mail.requireTls !== undefined) {
    transportOptions.requireTLS = mail.requireTls;
  }
  cachedTransporter = createTransport(transportOptions);
  cachedPoolKey = key;
  return cachedTransporter;
}

async function resolveMailLocale(to: string, request?: Request, explicitLocale?: string): Promise<MailLocale> {
  if (explicitLocale && hasLocale(routing.locales, explicitLocale)) {
    return explicitLocale;
  }
  const requestedLocale = request?.headers.get("x-kisalora-locale");
  if (requestedLocale && hasLocale(routing.locales, requestedLocale)) {
    return requestedLocale;
  }
  // Fallback to DB user.locale so background/reset emails match user's preferred language
  try {
    const [row] = await getDatabase()
      .select({ locale: authUser.locale })
      .from(authUser)
      .where(eq(authUser.email, to.toLowerCase()))
      .limit(1);
    if (row?.locale && hasLocale(routing.locales, row.locale)) {
      return row.locale;
    }
  } catch {
    // Ignore DB fallback errors during mail resolution
  }
  return routing.defaultLocale;
}

export async function dispatchTransactionalMail(
  settings: Settings,
  params: { to: string; subject: string; text: string; html: string; tag: string },
) {
  if (/[\r\n\0]/.test(params.to) || !params.to.trim()) {
    throw new Error("Invalid mail recipient address.");
  }
  const safeTo = params.to.trim();
  const safeSubject = params.subject.replace(/[\r\n]+/g, " ").trim();

  if (settings.mail.transport === "file") {
    const baseDir = getStorageBackend() === "s3" ? getScratchDir() : getStorageRoot();
    const folder = resolve(baseDir, "mail");
    await mkdir(folder, { recursive: true, mode: 0o700 });
    await writeFile(
      resolve(folder, `${Date.now()}-${randomUUID()}.txt`),
      `To: ${safeTo}\nSubject: ${safeSubject}\n\n${params.text}`,
      { mode: 0o600, flag: "wx" },
    );
    return;
  }

  const transporter = getPooledTransporter(settings.mail);
  try {
    await transporter.sendMail({
      from: { name: "Kisalora", address: settings.mail.from },
      to: safeTo,
      subject: safeSubject,
      text: params.text,
      html: params.html,
    });
  } catch (error) {
    log.error("SMTP transactional mail delivery failed", {
      tag: params.tag,
      error: error instanceof Error ? error.message.slice(0, 200) : String(error).slice(0, 200),
    });
    throw error;
  }
}

export async function sendAuthMail(
  settings: Settings,
  kind: MailKind,
  to: string,
  codeOrLink: string,
  request?: Request,
) {
  const locale = await resolveMailLocale(to, request);
  const built = kind === "verify"
    ? buildVerifyOtpEmail({ locale, code: codeOrLink })
    : buildPasswordResetEmail({ locale, resetUrl: codeOrLink });

  await dispatchTransactionalMail(settings, {
    to,
    subject: built.subject,
    text: built.text,
    html: built.html,
    tag: `auth.${kind}`,
  });
}

export async function sendBonusCreditResetMail(params: {
  to: string;
  name: string;
  locale?: string | null;
  planName: string;
  creditsAdded: number;
  expiresAt: Date;
}) {
  const settings = getAuthConfig();
  const locale = await resolveMailLocale(params.to, undefined, params.locale ?? undefined);
  const studioUrl = `${settings.url.replace(/\/$/, "")}/${locale}/studio`;
  const built = buildBonusCreditResetEmail({
    locale,
    name: params.name,
    planName: params.planName,
    creditsAdded: params.creditsAdded,
    expiresAt: params.expiresAt,
    studioUrl,
  });
  await dispatchTransactionalMail(settings, {
    to: params.to,
    subject: built.subject,
    text: built.text,
    html: built.html,
    tag: "credit.bonus_reset",
  });
}
