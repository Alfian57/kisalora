import "server-only";
import { eq } from "drizzle-orm";
import { hasLocale } from "next-intl";
import { getDatabase } from "@/db/client";
import { user as authUser } from "@/db/schema";
import { routing } from "@/i18n/routing";
import {
  buildPasswordResetEmail,
  buildVerifyOtpEmail,
  type MailLocale,
} from "@/lib/mail/templates";
import {
  dispatchTransactionalMail,
  sendBonusCreditResetMail,
  type MailSettings,
} from "@/lib/mail/transport";

export { dispatchTransactionalMail, sendBonusCreditResetMail };

type MailKind = "verify" | "reset";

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

export async function sendAuthMail(
  settings: MailSettings,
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
