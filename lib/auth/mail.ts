import "server-only";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { hasLocale } from "next-intl";
import { routing } from "@/i18n/routing";
import { getAuthConfig, getStorageRoot } from "@/lib/config";

type MailKind = "verify" | "reset";
type Settings = ReturnType<typeof getAuthConfig>;

const mailCopy = {
  en: {
    verify: ["Verify your Kisalora email", "Confirm your email address to open your studio."],
    reset: ["Reset your Kisalora password", "Use the link to choose a new password."],
  },
  id: {
    verify: ["Verifikasi email Kisalora", "Konfirmasikan alamat email untuk membuka studio."],
    reset: ["Atur ulang kata sandi Kisalora", "Gunakan tautan ini untuk memilih kata sandi baru."],
  },
};

export async function sendAuthMail(
  settings: Settings,
  kind: MailKind,
  to: string,
  link: string,
  request?: Request,
) {
  const requestedLocale = request?.headers.get("x-kisalora-locale");
  const locale = hasLocale(routing.locales, requestedLocale) ? requestedLocale : routing.defaultLocale;
  const [subject, instructions] = mailCopy[locale][kind];
  const text = `${instructions}\n\n${link}\n`;

  if (settings.deployment !== "production") {
    const folder = settings.deployment === "staging"
      ? resolve(getStorageRoot(), "mail")
      : resolve(/*turbopackIgnore: true*/ process.env.KISALORA_LOCAL_MAIL_DIR?.trim() || ".local/mail");
    await mkdir(folder, { recursive: true, mode: 0o700 });
    await writeFile(resolve(folder, `${Date.now()}-${randomUUID()}.txt`), `To: ${to}\nSubject: ${subject}\n\n${text}`, {
      mode: 0o600,
      flag: "wx",
    });
    return;
  }

  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${settings.resendApiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ from: settings.mailFrom, to: [to], subject, text }),
    signal: AbortSignal.timeout(8000),
  });

  if (!response.ok) {
    throw new Error("Transactional email delivery failed.");
  }
}
