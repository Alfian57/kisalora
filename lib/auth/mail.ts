import "server-only";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { hasLocale } from "next-intl";
import { createTransport } from "nodemailer";
import { routing } from "@/i18n/routing";
import { getAuthConfig, getScratchDir, getStorageBackend, getStorageRoot } from "@/lib/config";

type MailKind = "verify" | "reset";
type Settings = ReturnType<typeof getAuthConfig>;

const mailCopy = {
  en: {
    verify: ["Your Kisalora verification code", "Enter this code to verify your email. It expires in 10 minutes."],
    reset: ["Reset your Kisalora password", "Use the link to choose a new password."],
  },
  id: {
    verify: ["Kode verifikasi Kisalora", "Masukkan kode ini untuk verifikasi email. Kode berlaku 10 menit."],
    reset: ["Atur ulang kata sandi Kisalora", "Gunakan tautan ini untuk memilih kata sandi baru."],
  },
};

export async function sendAuthMail(
  settings: Settings,
  kind: MailKind,
  to: string,
  codeOrLink: string,
  request?: Request,
) {
  if (/[\r\n\0]/.test(to) || !to.trim()) {
    throw new Error("Invalid mail recipient address.");
  }
  const safeTo = to.trim();
  const requestedLocale = request?.headers.get("x-kisalora-locale");
  const locale = hasLocale(routing.locales, requestedLocale) ? requestedLocale : routing.defaultLocale;
  const [rawSubject, instructions] = mailCopy[locale][kind];
  const subject = rawSubject.replace(/[\r\n]+/g, " ");
  const text = `${instructions}\n\n${codeOrLink}\n`;

  if (settings.mail.transport === "file") {
    const baseDir = getStorageBackend() === "s3" ? getScratchDir() : getStorageRoot();
    const folder = resolve(baseDir, "mail");
    await mkdir(folder, { recursive: true, mode: 0o700 });
    await writeFile(resolve(folder, `${Date.now()}-${randomUUID()}.txt`), `To: ${safeTo}\nSubject: ${subject}\n\n${text}`, {
      mode: 0o600,
      flag: "wx",
    });
    return;
  }

  const secure = settings.mail.secure ?? settings.mail.port === 465;
  const transportOptions: Parameters<typeof createTransport>[0] = {
    host: settings.mail.host,
    port: settings.mail.port,
    secure,
    connectionTimeout: 4000,
    greetingTimeout: 4000,
    socketTimeout: 8000,
    disableFileAccess: true,
    disableUrlAccess: true,
  };
  if (settings.mail.user && settings.mail.pass) {
    transportOptions.auth = {
      user: settings.mail.user,
      pass: settings.mail.pass,
    };
    if (!secure && settings.mail.requireTls !== false) {
      transportOptions.requireTLS = true;
    }
  }
  if (settings.mail.requireTls !== undefined) {
    transportOptions.requireTLS = settings.mail.requireTls;
  }
  const transport = createTransport(transportOptions);
  await transport.sendMail({ from: { name: "Kisalora", address: settings.mail.from }, to: safeTo, subject, text });
}
