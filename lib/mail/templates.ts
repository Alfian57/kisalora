import { formatAppDateTime } from "@/lib/time/jakarta";

export type MailLocale = "en" | "id";

export function escapeHtml(raw: string): string {
  return raw
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function safeHref(url: string): string {
  const trimmed = url.trim();
  if (/^https?:\/\//i.test(trimmed)) return escapeHtml(trimmed);
  return "#";
}

function renderBrandedLayout(params: {
  locale: MailLocale;
  preheader: string;
  heading: string;
  bodyHtml: string;
  footerNote?: string;
}): string {
  const isId = params.locale === "id";
  const footer = params.footerNote ?? (
    isId
      ? "Email ini dikirim otomatis oleh Kisalora Studio. Jika Anda tidak meminta tindakan ini, Anda dapat mengabaikannya dengan aman."
      : "This automated email was sent by Kisalora Studio. If you did not request this action, you may safely ignore it."
  );

  return `<!doctype html>
<html lang="${params.locale}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${escapeHtml(params.heading)} · Kisalora</title>
</head>
<body style="margin:0;padding:0;background-color:#101214;color:#F1EFE7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <span style="display:none!important;visibility:hidden;opacity:0;color:transparent;height:0;width:0;">${escapeHtml(params.preheader)}</span>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#101214;padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:560px;background-color:#16191C;border:1px solid #2A3530;border-radius:16px;overflow:hidden;">
          <tr>
            <td style="background:linear-gradient(135deg,#10251F 0%,#16191C 100%);padding:24px 28px;border-bottom:1px solid #2A3530;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                <tr>
                  <td style="font-size:19px;font-weight:700;letter-spacing:0.04em;color:#DFBE78;">
                    KISALORA
                  </td>
                  <td align="right" style="font-size:12px;color:#8EC4A0;letter-spacing:0.06em;text-transform:uppercase;">
                    ${isId ? "Studio Dunia Kreatif" : "Creative Universe Studio"}
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:28px 28px 20px 28px;">
              <h1 style="margin:0 0 14px 0;font-size:22px;line-height:1.3;font-weight:700;color:#F1EFE7;">
                ${escapeHtml(params.heading)}
              </h1>
              ${params.bodyHtml}
            </td>
          </tr>
          <tr>
            <td style="padding:18px 28px 24px 28px;border-top:1px solid #232B27;background-color:#121517;">
              <p style="margin:0;font-size:12px;line-height:1.6;color:#9BA69F;">
                ${escapeHtml(footer)}
              </p>
              <p style="margin:8px 0 0 0;font-size:11px;color:#6E7A73;">
                &copy; ${new Date().getUTCFullYear()} Kisalora &middot; Asia/Jakarta (UTC+7)
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

export function buildVerifyOtpEmail(params: {
  locale: MailLocale;
  code: string;
  expiresAt?: Date;
}): { subject: string; text: string; html: string } {
  const isId = params.locale === "id";
  const expiry = params.expiresAt ?? new Date(Date.now() + 10 * 60_000);
  const expiryLabel = formatAppDateTime(expiry, params.locale);
  const subject = isId ? "Kode Verifikasi Kisalora" : "Your Kisalora Verification Code";
  const heading = isId ? "Verifikasi alamat email Anda" : "Verify your email address";
  const intro = isId
    ? "Masukkan kode verifikasi 6 digit di bawah ini untuk mengaktifkan akun Kisalora Anda."
    : "Enter the 6-digit verification code below to activate your Kisalora account.";
  const expiryText = isId
    ? `Kode ini berlaku selama 10 menit hingga ${expiryLabel}. Jangan bagikan kode ini kepada siapa pun.`
    : `This code expires in 10 minutes at ${expiryLabel}. Never share this code with anyone.`;

  const text = `${heading}\n\n${intro}\n\n${params.code}\n\n${expiryText}\n`;
  const html = renderBrandedLayout({
    locale: params.locale,
    preheader: `${subject}: ${params.code}`,
    heading,
    bodyHtml: `
      <p style="margin:0 0 20px 0;font-size:15px;line-height:1.65;color:#D6D3C9;">${escapeHtml(intro)}</p>
      <div style="margin:0 0 20px 0;padding:18px 20px;background-color:#10251F;border:1px solid #2D4A3E;border-radius:12px;text-align:center;">
        <span style="font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:32px;font-weight:700;letter-spacing:0.28em;color:#DFBE78;">${escapeHtml(params.code)}</span>
      </div>
      <p style="margin:0;font-size:13px;line-height:1.6;color:#9BA69F;">${escapeHtml(expiryText)}</p>
    `,
  });
  return { subject, text, html };
}

export function buildPasswordResetEmail(params: {
  locale: MailLocale;
  resetUrl: string;
  expiresAt?: Date;
}): { subject: string; text: string; html: string } {
  const isId = params.locale === "id";
  const expiry = params.expiresAt ?? new Date(Date.now() + 60 * 60_000);
  const expiryLabel = formatAppDateTime(expiry, params.locale);
  const subject = isId ? "Atur Ulang Kata Sandi Kisalora" : "Reset Your Kisalora Password";
  const heading = isId ? "Permintaan atur ulang kata sandi" : "Reset your password";
  const intro = isId
    ? "Klik tombol di bawah ini untuk memilih kata sandi baru bagi akun Kisalora Anda."
    : "Click the button below to choose a new password for your Kisalora account.";
  const cta = isId ? "Atur Ulang Kata Sandi" : "Reset Password";
  const expiryText = isId
    ? `Tautan ini berlaku hingga ${expiryLabel}.`
    : `This link expires at ${expiryLabel}.`;
  const fallback = isId
    ? "Jika tombol tidak berfungsi, salin dan tempel tautan berikut ke browser Anda:"
    : "If the button does not work, copy and paste this URL into your browser:";

  const text = `${heading}\n\n${intro}\n\n${params.resetUrl}\n\n${expiryText}\n`;
  const html = renderBrandedLayout({
    locale: params.locale,
    preheader: intro,
    heading,
    bodyHtml: `
      <p style="margin:0 0 22px 0;font-size:15px;line-height:1.65;color:#D6D3C9;">${escapeHtml(intro)}</p>
      <table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 22px 0;">
        <tr>
          <td style="border-radius:10px;background-color:#DFBE78;">
            <a href="${safeHref(params.resetUrl)}" style="display:inline-block;padding:12px 24px;font-size:15px;font-weight:700;color:#101214;text-decoration:none;">
              ${escapeHtml(cta)}
            </a>
          </td>
        </tr>
      </table>
      <p style="margin:0 0 12px 0;font-size:13px;line-height:1.6;color:#9BA69F;">${escapeHtml(expiryText)}</p>
      <p style="margin:0 0 6px 0;font-size:12px;color:#9BA69F;">${escapeHtml(fallback)}</p>
      <p style="margin:0;font-size:12px;word-break:break-all;color:#8EC4A0;">${escapeHtml(params.resetUrl)}</p>
    `,
  });
  return { subject, text, html };
}

export function buildBonusCreditResetEmail(params: {
  locale: MailLocale;
  name: string;
  planName: string;
  creditsAdded: number;
  expiresAt: Date;
  studioUrl: string;
}): { subject: string; text: string; html: string } {
  const isId = params.locale === "id";
  const expiryLabel = formatAppDateTime(params.expiresAt, params.locale);
  const subject = isId
    ? `Bonus Reset Kredit +${params.creditsAdded} Kredit Kisalora!`
    : `Bonus Credit Reset: +${params.creditsAdded} Kisalora Credits!`;
  const heading = isId
    ? `Halo ${params.name || "Kreator"}, kredit paket Anda telah diisi ulang!`
    : `Hi ${params.name || "Creator"}, your plan credits have been replenished!`;
  const intro = isId
    ? `Kami menambahkan +${params.creditsAdded} kredit bonus untuk memulihkan kuota paket ${params.planName} Anda secara penuh. Kredit Top-Up yang Anda beli tetap utuh dan tidak berkurang.`
    : `We added +${params.creditsAdded} bonus credits to top up your ${params.planName} plan allowance back to 100%. Any purchased Top-Up credits remain completely untouched.`;
  const expiryText = isId
    ? `Kredit bonus ini dapat digunakan hingga ${expiryLabel}.`
    : `These bonus credits can be used until ${expiryLabel}.`;
  const cta = isId ? "Buka Studio Kisalora" : "Open Kisalora Studio";

  const text = `${heading}\n\n${intro}\n\n${expiryText}\n\n${params.studioUrl}\n`;
  const html = renderBrandedLayout({
    locale: params.locale,
    preheader: intro,
    heading,
    bodyHtml: `
      <p style="margin:0 0 18px 0;font-size:15px;line-height:1.65;color:#D6D3C9;">${escapeHtml(intro)}</p>
      <div style="margin:0 0 20px 0;padding:16px 20px;background-color:#10251F;border:1px solid #2D4A3E;border-radius:12px;">
        <div style="font-size:12px;text-transform:uppercase;letter-spacing:0.08em;color:#8EC4A0;">${escapeHtml(params.planName)}</div>
        <div style="margin-top:4px;font-size:28px;font-weight:700;color:#DFBE78;">+${params.creditsAdded} ${isId ? "Kredit" : "Credits"}</div>
      </div>
      <p style="margin:0 0 20px 0;font-size:13px;line-height:1.6;color:#9BA69F;">${escapeHtml(expiryText)}</p>
      <table role="presentation" cellspacing="0" cellpadding="0" border="0">
        <tr>
          <td style="border-radius:10px;background-color:#DFBE78;">
            <a href="${safeHref(params.studioUrl)}" style="display:inline-block;padding:12px 24px;font-size:15px;font-weight:700;color:#101214;text-decoration:none;">
              ${escapeHtml(cta)}
            </a>
          </td>
        </tr>
      </table>
    `,
  });
  return { subject, text, html };
}
