import { formatAppDateTime } from "@/lib/time/jakarta";

export type MailLocale = "en" | "id";

export const MAIL_LOGO_CID = "kisalora-emblem";

const FONT_STACK = "'Plus Jakarta Sans',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const MONO_STACK = "ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace";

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

function safeImgSrc(src: string): string {
  const trimmed = src.trim();
  if (trimmed === `cid:${MAIL_LOGO_CID}` || /^https?:\/\//i.test(trimmed)) {
    return escapeHtml(trimmed);
  }
  return `cid:${MAIL_LOGO_CID}`;
}

function renderPrimaryButton(label: string, href: string): string {
  return `
    <table role="presentation" cellspacing="0" cellpadding="0" border="0">
      <tr>
        <td align="center" style="border-radius:7px;background-color:#DFBE78;">
          <a href="${safeHref(href)}" style="display:inline-block;padding:10px 18px;font-family:${FONT_STACK};font-size:13px;font-weight:700;line-height:1.35;color:#161E1A;text-decoration:none;border-radius:7px;">
            ${escapeHtml(label)}
          </a>
        </td>
      </tr>
    </table>
  `;
}

function renderBrandedLayout(params: {
  locale: MailLocale;
  preheader: string;
  heading: string;
  bodyHtml: string;
  logoSrc?: string;
  footerNote?: string;
}): string {
  const isId = params.locale === "id";
  const footer = params.footerNote ?? (
    isId
      ? "Email ini dikirim otomatis oleh Kisalora Studio. Jika Anda tidak meminta tindakan ini, Anda dapat mengabaikannya."
      : "This automated email was sent by Kisalora Studio. If you did not request this action, you may safely ignore it."
  );
  const logoSrc = safeImgSrc(params.logoSrc ?? `cid:${MAIL_LOGO_CID}`);

  return `<!doctype html>
<html lang="${params.locale}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="color-scheme" content="dark">
  <meta name="supported-color-schemes" content="dark">
  <title>${escapeHtml(params.heading)} · Kisalora</title>
</head>
<body style="margin:0;padding:0;background-color:#101214;color:#F1EFE7;font-family:${FONT_STACK};-webkit-font-smoothing:antialiased;">
  <div style="display:none;max-height:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px;color:#101214;opacity:0;">
    ${escapeHtml(params.preheader)}&#847; &#847; &#847; &#847; &#847; &#847; &#847; &#847; &#847; &#847;
  </div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#101214;padding:40px 16px 48px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:520px;">
          <tr>
            <td align="center" style="padding:0 4px 20px 4px;">
              <table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:0 auto;">
                <tr>
                  <td valign="middle" style="padding-right:10px;">
                    <img src="${logoSrc}" alt="Kisalora" width="30" height="30" style="display:block;width:30px;height:30px;border:0;outline:none;text-decoration:none;" />
                  </td>
                  <td valign="middle" style="font-family:Georgia,'Times New Roman',serif;font-size:22px;font-weight:700;letter-spacing:-0.03em;line-height:1;color:#F1EFE7;">
                    Kisalora
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="background-color:#181B1E;border:1px solid #303539;border-radius:12px;padding:30px 32px;">
              <h1 style="margin:0 0 10px 0;font-family:${FONT_STACK};font-size:20px;line-height:1.3;font-weight:700;letter-spacing:-0.025em;color:#F1EFE7;">
                ${escapeHtml(params.heading)}
              </h1>
              ${params.bodyHtml}
            </td>
          </tr>
          <tr>
            <td style="padding:20px 4px 0 4px;">
              <p style="margin:0;font-size:12px;line-height:1.6;color:#7D8789;">
                ${escapeHtml(footer)}
              </p>
              <p style="margin:8px 0 0 0;font-size:11.5px;line-height:1.5;color:#626B6D;">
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
  logoSrc?: string;
}): { subject: string; text: string; html: string } {
  const isId = params.locale === "id";
  const expiry = params.expiresAt ?? new Date(Date.now() + 10 * 60_000);
  const expiryLabel = formatAppDateTime(expiry, params.locale);
  const subject = isId ? "Kode Verifikasi Kisalora" : "Your Kisalora Verification Code";
  const heading = isId ? "Verifikasi alamat email Anda" : "Verify your email address";
  const intro = isId
    ? "Masukkan kode verifikasi 6 digit berikut untuk mengaktifkan akun Kisalora Anda."
    : "Enter the 6-digit verification code below to activate your Kisalora account.";
  const expiryText = isId
    ? `Kode berlaku selama 10 menit hingga ${expiryLabel}. Jangan bagikan kode ini kepada siapa pun.`
    : `This code expires in 10 minutes at ${expiryLabel}. Never share this code with anyone.`;

  const text = `${heading}\n\n${intro}\n\n${params.code}\n\n${expiryText}\n`;
  const html = renderBrandedLayout({
    locale: params.locale,
    preheader: `${subject}: ${params.code}`,
    heading,
    logoSrc: params.logoSrc,
    bodyHtml: `
      <p style="margin:0 0 22px 0;font-size:14px;line-height:1.65;color:#ABB3B5;">${escapeHtml(intro)}</p>
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 20px 0;background-color:#101214;border:1px solid #303539;border-radius:8px;">
        <tr>
          <td align="center" style="padding:18px 20px;">
            <span style="font-family:${MONO_STACK};font-size:30px;font-weight:700;letter-spacing:0.28em;line-height:1.2;color:#DFBE78;padding-left:0.28em;">${escapeHtml(params.code)}</span>
          </td>
        </tr>
      </table>
      <p style="margin:0;font-size:12.5px;line-height:1.6;color:#8D9799;">${escapeHtml(expiryText)}</p>
    `,
  });
  return { subject, text, html };
}

export function buildPasswordResetEmail(params: {
  locale: MailLocale;
  resetUrl: string;
  expiresAt?: Date;
  logoSrc?: string;
}): { subject: string; text: string; html: string } {
  const isId = params.locale === "id";
  const expiry = params.expiresAt ?? new Date(Date.now() + 60 * 60_000);
  const expiryLabel = formatAppDateTime(expiry, params.locale);
  const subject = isId ? "Atur Ulang Kata Sandi Kisalora" : "Reset Your Kisalora Password";
  const heading = isId ? "Atur ulang kata sandi Anda" : "Reset your password";
  const intro = isId
    ? "Klik tombol di bawah ini untuk memilih kata sandi baru bagi akun Kisalora Anda."
    : "Click the button below to choose a new password for your Kisalora account.";
  const cta = isId ? "Atur Ulang Kata Sandi" : "Reset Password";
  const expiryText = isId
    ? `Tautan ini berlaku hingga ${expiryLabel}.`
    : `This link expires at ${expiryLabel}.`;
  const fallback = isId
    ? "Jika tombol tidak berfungsi, salin tautan berikut ke browser Anda:"
    : "If the button does not work, copy and paste this link into your browser:";

  const text = `${heading}\n\n${intro}\n\n${params.resetUrl}\n\n${expiryText}\n`;
  const html = renderBrandedLayout({
    locale: params.locale,
    preheader: intro,
    heading,
    logoSrc: params.logoSrc,
    bodyHtml: `
      <p style="margin:0 0 22px 0;font-size:14px;line-height:1.65;color:#ABB3B5;">${escapeHtml(intro)}</p>
      <div style="margin:0 0 20px 0;">
        ${renderPrimaryButton(cta, params.resetUrl)}
      </div>
      <p style="margin:0 0 20px 0;font-size:12.5px;line-height:1.6;color:#8D9799;">${escapeHtml(expiryText)}</p>
      <p style="margin:0 0 6px 0;font-size:12px;line-height:1.5;color:#7D8789;">${escapeHtml(fallback)}</p>
      <p style="margin:0;font-family:${MONO_STACK};font-size:11.5px;line-height:1.55;word-break:break-all;color:#93C6A4;">
        <a href="${safeHref(params.resetUrl)}" style="color:#93C6A4;text-decoration:none;">${escapeHtml(params.resetUrl)}</a>
      </p>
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
  logoSrc?: string;
}): { subject: string; text: string; html: string } {
  const isId = params.locale === "id";
  const expiryLabel = formatAppDateTime(params.expiresAt, params.locale);
  const subject = isId
    ? `Bonus Reset Kredit +${params.creditsAdded} Kredit Kisalora!`
    : `Bonus Credit Reset: +${params.creditsAdded} Kisalora Credits!`;
  const heading = isId
    ? `Halo ${params.name || "Kreator"}, kredit paket Anda telah diisi ulang`
    : `Hi ${params.name || "Creator"}, your plan credits have been replenished`;
  const intro = isId
    ? `Kami menambahkan +${params.creditsAdded} kredit bonus untuk memulihkan kuota paket ${params.planName} Anda secara penuh. Kredit Top-Up yang Anda beli tetap utuh.`
    : `We added +${params.creditsAdded} bonus credits to restore your ${params.planName} plan allowance to 100%. Purchased Top-Up credits remain untouched.`;
  const expiryText = isId
    ? `Kredit bonus dapat digunakan hingga ${expiryLabel}.`
    : `Bonus credits can be used until ${expiryLabel}.`;
  const cta = isId ? "Buka Studio Kisalora" : "Open Kisalora Studio";

  const text = `${heading}\n\n${intro}\n\n${expiryText}\n\n${params.studioUrl}\n`;
  const html = renderBrandedLayout({
    locale: params.locale,
    preheader: `${subject} · ${params.planName}`,
    heading,
    logoSrc: params.logoSrc,
    bodyHtml: `
      <p style="margin:0 0 22px 0;font-size:14px;line-height:1.65;color:#ABB3B5;">${escapeHtml(intro)}</p>
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 22px 0;background-color:#14221D;border:1px solid #3A604B;border-radius:8px;">
        <tr>
          <td style="padding:16px 18px;">
            <div style="font-size:12px;font-weight:600;color:#93C6A4;">${escapeHtml(params.planName)}</div>
            <div style="margin-top:4px;font-family:${MONO_STACK};font-size:26px;font-weight:700;line-height:1.2;color:#DFBE78;">
              +${params.creditsAdded} ${isId ? "Kredit" : "Credits"}
            </div>
            <div style="margin-top:6px;font-size:12px;line-height:1.5;color:#ABB3B5;">${escapeHtml(expiryText)}</div>
          </td>
        </tr>
      </table>
      ${renderPrimaryButton(cta, params.studioUrl)}
    `,
  });
  return { subject, text, html };
}
