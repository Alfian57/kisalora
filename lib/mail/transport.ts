import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { createTransport, type Transporter } from "nodemailer";
import { getAuthConfig, getScratchDir, getStorageBackend, getStorageRoot } from "@/lib/config";
import { createLogger } from "@/lib/logger";
import { buildBonusCreditResetEmail, MAIL_LOGO_CID, type MailLocale } from "@/lib/mail/templates";

const log = createLogger("mail");

export type MailSettings = ReturnType<typeof getAuthConfig>;
type SmtpConfig = Extract<MailSettings["mail"], { transport: "smtp" }>;

let cachedPoolKey = "";
let cachedTransporter: Transporter | null = null;
let cachedMailLogo: Buffer | null | undefined;

async function getMailLogoBuffer(): Promise<Buffer | null> {
  if (cachedMailLogo !== undefined) return cachedMailLogo;
  for (const relativePath of [
    "public/brand/kisalora-emblem-mail.png",
    "public/brand/kisalora-emblem-transparent.png",
  ]) {
    try {
      cachedMailLogo = await readFile(resolve(/*turbopackIgnore: true*/ process.cwd(), relativePath));
      return cachedMailLogo;
    } catch {
      // Try next fallback asset
    }
  }
  cachedMailLogo = null;
  return null;
}

function getPooledTransporter(mail: SmtpConfig): Transporter {
  const secure = mail.secure ?? mail.port === 465;
  const passDigest = mail.pass ? createHash("sha256").update(mail.pass).digest("hex").slice(0, 16) : "";
  const key = `${mail.host}:${mail.port}:${secure}:${mail.user ?? ""}:${passDigest}:${mail.requireTls ?? ""}`;
  if (cachedTransporter && cachedPoolKey === key) return cachedTransporter;
  if (cachedTransporter) {
    cachedTransporter.close?.();
  }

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

export async function dispatchTransactionalMail(
  settings: MailSettings,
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
  const needsLogo = params.html.includes(`cid:${MAIL_LOGO_CID}`);
  const logoBuffer = needsLogo ? await getMailLogoBuffer() : null;
  try {
    await transporter.sendMail({
      from: { name: "Kisalora", address: settings.mail.from },
      to: safeTo,
      subject: safeSubject,
      text: params.text,
      html: params.html,
      ...(logoBuffer
        ? {
            attachments: [{
              filename: "kisalora-emblem.png",
              content: logoBuffer,
              cid: MAIL_LOGO_CID,
              contentType: "image/png",
              contentDisposition: "inline",
            }],
          }
        : {}),
    });
  } catch (error) {
    log.error("SMTP transactional mail delivery failed", {
      tag: params.tag,
      error: error instanceof Error ? error.message.slice(0, 200) : String(error).slice(0, 200),
    });
    throw error;
  }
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
  const locale: MailLocale = params.locale === "id" ? "id" : "en";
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
