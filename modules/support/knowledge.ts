import "server-only";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import enMessages from "@/messages/en.json";
import idMessages from "@/messages/id.json";
import { getDatabase } from "@/db/client";
import { listModels } from "@/modules/generation/service";
import { activePlanCatalog } from "@/modules/plans/service";
import { PERMANENT_VOUCHER_CODE } from "@/modules/billing/vouchers";

export type SupportLocale = "en" | "id";

export type SupportChunk = {
  id: string;
  title: string;
  source: string;
  text: string;
  href?: string;
  locale: "both" | SupportLocale;
};

/**
 * STRICT SECURITY ALLOWLIST:
 * Only public, non-operational product documents may ever be indexed by the customer support RAG.
 * Internal architecture, security audits, deployment, runbooks, env files, source code, and DB/admin
 * records (07, 08, 12, 13, 14, 16, etc.) are intentionally excluded.
 */
export const ALLOWED_PUBLIC_DOC_FILES: readonly { file: string; label: string; hrefEn: string; hrefId: string }[] = [
  { file: "docs/kisaloka/01-product-vision-and-mvp.md", label: "Product Overview", hrefEn: "/en/help", hrefId: "/id/help" },
  { file: "docs/kisaloka/03-functional-requirements.md", label: "Getting Started & Workflows", hrefEn: "/en/studio", hrefId: "/id/studio" },
  { file: "docs/kisaloka/04-ux-ui-spec.md", label: "Projects, Characters & Stories", hrefEn: "/en/studio", hrefId: "/id/studio" },
  { file: "docs/kisaloka/05-plans-pricing-credits.md", label: "Plans, Credits & Vouchers", hrefEn: "/en/studio/billing", hrefId: "/id/studio/billing" },
  { file: "docs/kisaloka/06-ai-generation-continuity.md", label: "AI Models & Consistency", hrefEn: "/en/studio", hrefId: "/id/studio" },
  { file: "docs/kisaloka/10-storage-media-rendering.md", label: "Media Library & Exports", hrefEn: "/en/studio", hrefId: "/id/studio" },
  { file: "docs/kisaloka/11-billing-credit-ledger.md", label: "Billing & Credits", hrefEn: "/en/studio/billing", hrefId: "/id/studio/billing" },
];

export const ALLOWED_SUPPORT_HREFS: ReadonlySet<string> = new Set([
  "/en", "/id",
  "/en/studio", "/id/studio",
  "/en/studio/billing", "/id/studio/billing",
  "/en/studio/settings", "/id/studio/settings",
  "/en/studio/portfolio", "/id/studio/portfolio",
  "/en/studio/jobs", "/id/studio/jobs",
  "/en/help", "/id/help",
  "/en/privacy", "/id/privacy",
  "/en/sign-up", "/id/sign-up",
  "/en/sign-in", "/id/sign-in",
]);

function cleanMarkdown(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[>*_`#]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function splitMarkdownSections(
  raw: string,
  meta: { file: string; label: string; hrefEn: string; hrefId: string },
): SupportChunk[] {
  const sections = raw.split(/\n(?=##?\s+)/);
  const chunks: SupportChunk[] = [];
  let idx = 0;

  for (const section of sections) {
    const lines = section.trim().split("\n");
    const heading = lines[0]?.replace(/^#+\s*/, "").trim() || meta.label;
    const body = cleanMarkdown(lines.slice(1).join("\n"));
    if (body.length < 30) continue;

    // Split long sections into ~520 char overlapping chunks
    for (let pos = 0; pos < body.length && idx < 40; pos += 480) {
      const slice = body.slice(pos, pos + 540).trim();
      if (slice.length < 24) continue;
      chunks.push({
        id: `${meta.file}:${idx}`,
        title: heading.slice(0, 80),
        source: meta.label,
        text: slice,
        href: meta.hrefEn,
        locale: "both",
      });
      idx += 1;
    }
  }
  return chunks;
}

function extractFaqChunks(locale: SupportLocale): SupportChunk[] {
  const source = locale === "id" ? idMessages : enMessages;
  const faq = source.landing?.faq;
  const chunks: SupportChunk[] = [];
  if (faq && Array.isArray(faq.items)) {
    faq.items.forEach((item: { question?: string; answer?: string }, i: number) => {
      if (item.question && item.answer) {
        chunks.push({
          id: `faq:${locale}:${i}`,
          title: item.question.slice(0, 90),
          source: locale === "id" ? "FAQ Publik" : "Public FAQ",
          text: `${item.question} — ${item.answer}`,
          href: `/${locale}/help`,
          locale,
        });
      }
    });
  }
  return chunks;
}

function staticFeatureChunks(): SupportChunk[] {
  return [
    {
      id: "feature:voucher:en",
      title: `Discount Voucher ${PERMANENT_VOUCHER_CODE}`,
      source: "Vouchers & Discounts",
      text: `You can apply the permanent promo voucher ${PERMANENT_VOUCHER_CODE} during checkout for 10% off (up to $3.00 maximum discount) on eligible plans and credit top-ups.`,
      href: "/en/studio/billing",
      locale: "en",
    },
    {
      id: "feature:voucher:id",
      title: `Voucher Diskon ${PERMANENT_VOUCHER_CODE}`,
      source: "Voucher & Diskon",
      text: `Anda dapat memakai voucher promo permanen ${PERMANENT_VOUCHER_CODE} saat checkout untuk diskon 10% (potongan maksimal $3,00) pada paket dan top-up kredit yang memenuhi syarat.`,
      href: "/id/studio/billing",
      locale: "id",
    },
    {
      id: "feature:mcp:en",
      title: "MCP Server for AI Agents",
      source: "MCP Integration",
      text: "Connect external AI agents (Claude Code, Codex CLI, Antigravity) in Studio Settings -> MCP Access. Create a scoped personal token (read, write, generate) and copy the ready-to-use config pointing to /api/v1/mcp.",
      href: "/en/studio/settings",
      locale: "en",
    },
    {
      id: "feature:mcp:id",
      title: "Server MCP untuk AI Agent",
      source: "Integrasi MCP",
      text: "Hubungkan AI agent eksternal (Claude Code, Codex CLI, Antigravity) melalui Pengaturan Studio -> Akses MCP. Buat token personal ber-scope (read, write, generate) lalu salin konfigurasi ke /api/v1/mcp.",
      href: "/id/studio/settings",
      locale: "id",
    },
    {
      id: "feature:avatar:en",
      title: "Edit Profile Avatar",
      source: "Account Settings",
      text: "Update your profile avatar in Studio Settings with built-in circular crop, zoom, pan, rotate, flip, brightness, and contrast tools. Your avatar syncs across the navbar, portfolio, creator page, and collaborator list.",
      href: "/en/studio/settings",
      locale: "en",
    },
    {
      id: "feature:avatar:id",
      title: "Edit Avatar Profil",
      source: "Pengaturan Akun",
      text: "Perbarui avatar profil di Pengaturan Studio dengan alat potong lingkaran, zoom, geser, putar, balik, kecerahan, dan kontras. Avatar tampil otomatis di navbar, portofolio, halaman kreator, dan daftar kolaborator.",
      href: "/id/studio/settings",
      locale: "id",
    },
    {
      id: "feature:tour:en",
      title: "Interactive Feature Tours",
      source: "Studio Guide",
      text: "Kisalora includes two guided spotlight tours: one for the Studio Hub and one inside each Project Workspace. Replay either tour anytime using the ? button in the top workspace bar.",
      href: "/en/studio",
      locale: "en",
    },
    {
      id: "feature:tour:id",
      title: "Tur Panduan Interaktif",
      source: "Panduan Studio",
      text: "Kisalora menyediakan dua tur panduan interaktif: satu untuk Studio Hub dan satu di dalam ruang kerja proyek. Anda dapat memutar ulang tur kapan saja lewat tombol ? di bar atas.",
      href: "/id/studio",
      locale: "id",
    },
    {
      id: "feature:refs:en",
      title: "Multi-Angle Character Reference Sheets",
      source: "Character Consistency",
      text: "Characters support 10 reference slots (front, back, sideLeft, sideRight, threeQuarter, faceDetail, bodyDetail, outfitDetail, expression, pose) with notes so AI generations stay consistent across shots.",
      href: "/en/studio",
      locale: "en",
    },
    {
      id: "feature:refs:id",
      title: "Referensi Multi-Sudut Karakter",
      source: "Konsistensi Karakter",
      text: "Setiap karakter mendukung 10 slot referensi (depan, belakang, samping kiri/kanan, tiga perempat, detail wajah, detail tubuh, detail kostum, ekspresi, dan pose) agar hasil generate AI tetap konsisten.",
      href: "/id/studio",
      locale: "id",
    },
  ];
}

let cachedStaticChunks: SupportChunk[] | null = null;
let cachedDynamicChunks: { at: number; chunks: SupportChunk[] } | null = null;
const DYNAMIC_TTL_MS = 60_000;

export async function loadStaticSupportChunks(): Promise<SupportChunk[]> {
  if (cachedStaticChunks) return cachedStaticChunks;
  const chunks: SupportChunk[] = [
    ...extractFaqChunks("en"),
    ...extractFaqChunks("id"),
    ...staticFeatureChunks(),
  ];

  for (const entry of ALLOWED_PUBLIC_DOC_FILES) {
    try {
      const fullPath = resolve(/*turbopackIgnore: true*/ process.cwd(), entry.file);
      const content = await readFile(fullPath, "utf8");
      chunks.push(...splitMarkdownSections(content, entry));
    } catch {
      // Skip if doc file is absent in a minimal runtime image
    }
  }
  cachedStaticChunks = chunks;
  return chunks;
}

async function loadPublicCatalogChunks(): Promise<SupportChunk[]> {
  const now = Date.now();
  if (cachedDynamicChunks && now - cachedDynamicChunks.at < DYNAMIC_TTL_MS) {
    return cachedDynamicChunks.chunks;
  }
  const chunks: SupportChunk[] = [];
  try {
    const [plans, models] = await Promise.all([
      activePlanCatalog(),
      listModels(getDatabase()),
    ]);
    for (const plan of plans) {
      const price = plan.priceCents === 0 ? "Free / Gratis" : `$${(plan.priceCents / 100).toFixed(2)}/mo`;
      const modelCount = plan.limits.allowedModelCodes?.length ?? 0;
      chunks.push({
        id: `plan:${plan.code}`,
        title: `Plan: ${plan.code}`,
        source: "Live Plan Catalog",
        text: `${plan.code} plan (${price}): ${plan.limits.credits} monthly AI credits, up to ${plan.limits.universes} projects, ${plan.limits.characters} characters per project, ${plan.limits.stories} stories, ${plan.limits.shots} shots per story, ${plan.limits.monthlyLlmCalls ?? 0} LLM calls/mo, and ${modelCount} enabled AI models.`,
        href: "/en/studio/billing",
        locale: "both",
      });
    }
    const byKind = new Map<string, string[]>();
    for (const m of models) {
      const list = byKind.get(m.kind) ?? [];
      list.push(`${m.displayName} (${m.credits} cr)`);
      byKind.set(m.kind, list);
    }
    for (const [kind, names] of byKind.entries()) {
      chunks.push({
        id: `models:${kind}`,
        title: `AI Models: ${kind.toUpperCase()}`,
        source: "Live AI Model Catalog",
        text: `Available ${kind} AI models in Kisalora: ${names.join(", ")}.`,
        href: "/en/studio",
        locale: "both",
      });
    }
  } catch {
    // Graceful fallback when DB is unavailable in isolated unit tests
  }
  cachedDynamicChunks = { at: now, chunks };
  return chunks;
}

export async function getSupportKnowledgeBase(): Promise<SupportChunk[]> {
  const [staticChunks, dynamicChunks] = await Promise.all([
    loadStaticSupportChunks(),
    loadPublicCatalogChunks(),
  ]);
  return [...staticChunks, ...dynamicChunks];
}
