import "server-only";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import enMessages from "@/messages/en.json";
import idMessages from "@/messages/id.json";
import { getDatabase } from "@/db/client";
import { cachedRead } from "@/lib/cache/cache-service";
import { CacheTag } from "@/lib/cache/tags";
import { modelPermittedByContentPolicy } from "@/modules/generation/content-policy";
import {
  applyProviderFallbacksToPlanLimits,
  getProviderAvailabilityMap,
} from "@/modules/generation/provider-availability";
import { listModels } from "@/modules/generation/service";
import { activePlanCatalog } from "@/modules/plans/service";
import { PERMANENT_VOUCHER_CODE } from "@/modules/billing/vouchers";

export type SupportLocale = "en" | "id";

export type SupportTopic =
  | "voucher"
  | "plans"
  | "credits"
  | "models"
  | "mcp"
  | "avatar"
  | "tour"
  | "characters"
  | "workflow"
  | "privacy"
  | "faq"
  | "docs";

export type SupportChunk = {
  id: string;
  title: string;
  source: string;
  text: string;
  href?: string;
  locale: SupportLocale;
  topic: SupportTopic;
  curated?: boolean;
};

/**
 * STRICT SECURITY ALLOWLIST:
 * Only public, non-operational product documents may ever be indexed by the customer support RAG.
 * Internal architecture, security audits, deployment, runbooks, env files, source code, and DB/admin
 * records (07, 08, 12, 13, 14, 16, etc.) are intentionally excluded.
 */
export const ALLOWED_PUBLIC_DOC_FILES: readonly { file: string; label: string; hrefEn: string; hrefId: string }[] = [
  { file: "docs/kisaloka/01-product-business.md", label: "Product Overview", hrefEn: "/en/support", hrefId: "/id/support" },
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
  "/en/studio/mcp", "/id/studio/mcp",
  "/en/studio/portfolio", "/id/studio/portfolio",
  "/en/studio/jobs", "/id/studio/jobs",
  "/en/support", "/id/support",
  "/en/privacy", "/id/privacy",
  "/en/terms", "/id/terms",
  "/en/refund-policy", "/id/refund-policy",
  "/en/acceptable-use", "/id/acceptable-use",
  "/en/sign-up", "/id/sign-up",
  "/en/sign-in", "/id/sign-in",
]);

/**
 * Exclude internal engineering/spec sections inside planning docs so internal jargon
 * never leaks into customer-facing replies.
 */
const INTERNAL_SECTION_HEADING_PATTERN =
  /\b(implemented|guardrail|schema|migration|acceptance|contract|ledger\s+table|append-only\s+ledger|webhook|idempotency|margin|unit\s+economics|cost\s+ceiling|admin-managed|reconciliation|database|api\s+endpoint|rate\s+limit|outbox|worker|business\s+model|product\s+success\s+metrics|payment\s+provider\s+decision|entitlement\s+mechanics|operational\s+protection|reservation\s+transaction|export\s+and\s+backup|generation\s+provider\s+abstraction|job\s+lifecycle|data\s+transmission|dodo\s+catalogue\s+provisioning|dodo\s+content\s+safety|ai\s+credit\s+catalog|lifecycle)\b/i;

const PUBLIC_CHAT_EXCLUDED_MODELS: ReadonlySet<string> = new Set([
  "audio-voice-changer",
  "audio-dubbing",
  "video-lipsync",
]);

function cleanMarkdown(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/^\s*\d+\.\s+/gm, "")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/[>*_#]+/g, "")
    .replace(/\|/g, " ")
    .replace(/\s+([,.;:!?])/g, "$1")
    .replace(/\(\s+/g, "(")
    .replace(/\s+\)/g, ")")
    .replace(/\s+/g, " ")
    .trim();
}

function splitIntoSentenceChunks(body: string, maxChars = 440): string[] {
  if (body.length <= maxChars) return [body];
  const sentences = body.split(/(?<=[.!?])\s+/).filter((s) => s.trim().length > 0);
  const parts: string[] = [];
  let current = "";

  for (const sentence of sentences) {
    if (!current) {
      current = sentence;
      continue;
    }
    if (current.length + 1 + sentence.length <= maxChars) {
      current = `${current} ${sentence}`;
    } else {
      parts.push(current.trim());
      current = sentence;
    }
  }
  if (current.trim().length >= 24) {
    parts.push(current.trim());
  }
  return parts;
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
    if (INTERNAL_SECTION_HEADING_PATTERN.test(heading)) continue;
    const body = cleanMarkdown(lines.slice(1).join("\n"));
    if (body.length < 30) continue;

    // Public docs in docs/kisaloka/ are written in English; keep them strictly locale: "en"
    for (const slice of splitIntoSentenceChunks(body, 440)) {
      if (idx >= 32) break;
      if (slice.length < 24) continue;
      chunks.push({
        id: `${meta.file}:${idx}`,
        title: heading.slice(0, 80),
        source: meta.label,
        text: slice,
        href: meta.hrefEn,
        locale: "en",
        topic: "docs",
        curated: false,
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
          text: item.answer.trim(),
          href: `/${locale}/support`,
          locale,
          topic: "faq",
          curated: true,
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
      text: `You can apply the active promo code ${PERMANENT_VOUCHER_CODE} at checkout to get 10% off (up to $3.00 maximum discount) on eligible plans and credit top-ups.`,
      href: "/en/studio/billing",
      locale: "en",
      topic: "voucher",
      curated: true,
    },
    {
      id: "feature:voucher:id",
      title: `Voucher Diskon ${PERMANENT_VOUCHER_CODE}`,
      source: "Voucher & Diskon",
      text: `Voucher promo yang aktif saat ini adalah ${PERMANENT_VOUCHER_CODE}. Masukkan kode tersebut saat checkout untuk mendapatkan diskon 10% (potongan maksimal $3,00) pada paket langganan maupun top-up kredit yang memenuhi syarat.`,
      href: "/id/studio/billing",
      locale: "id",
      topic: "voucher",
      curated: true,
    },
    {
      id: "feature:credits:en",
      title: "AI Credits & Optional Top-Up Packs",
      source: "Billing & Credits",
      text: "Every AI generation (image, video, voice, or storyboard LLM) reserves credits based on the selected model and commits them once finished. Optional one-time top-up packs are available on all plans in USD via Dodo Payments: Starter Boost ($9.99 / 500 credits), Creator Boost ($27.99 / 1,600 credits), Studio Boost ($59.99 / 3,800 credits), and Production Mega ($129.99 / 9,000 credits). Purchased top-up credits remain valid while your account is active and are non-transferable with no cash value.",
      href: "/en/studio/billing",
      locale: "en",
      topic: "credits",
      curated: true,
    },
    {
      id: "feature:credits:id",
      title: "Kredit AI & Paket Top-Up Opsional",
      source: "Tagihan & Kredit",
      text: "Setiap generasi AI (gambar, video, suara, atau LLM naskah) memotong kredit sesuai model yang dipilih; jika gagal, kredit dikembalikan otomatis. Paket top-up sekali bayar dalam USD via Dodo Payments tersedia untuk semua paket: Starter Boost ($9.99 / 500 kredit), Creator Boost ($27.99 / 1.600 kredit), Studio Boost ($59.99 / 3.800 kredit), dan Production Mega ($129.99 / 9.000 kredit). Kredit top-up berlaku selama akun aktif, tidak dapat dipindahtangankan, dan tidak dapat diuangkan.",
      href: "/id/studio/billing",
      locale: "id",
      topic: "credits",
      curated: true,
    },
    {
      id: "feature:refund:en",
      title: "Refund & Cancellation Policy",
      source: "Refund Policy",
      text: "All paid subscriptions and top-up packs are billed in USD through Dodo Payments (Merchant of Record). Cancel recurring renewal anytime from Studio Billing or the Dodo customer portal. Unused initial subscriptions and unopened credit top-up packs qualify for a 14-calendar-day refund—open the settled transaction in Studio Billing and choose \"Need help with this charge?\" to submit a guided request (or email support@kisalora.studio). Approved refunds return only to the original payment method in 3–15 business days, and bank tracking references (ARN/STAN/RRN) appear on the transaction detail page once issued.",
      href: "/en/refund-policy",
      locale: "en",
      topic: "faq",
      curated: true,
    },
    {
      id: "feature:refund:id",
      title: "Kebijakan Refund & Pembatalan",
      source: "Kebijakan Refund",
      text: "Semua langganan berbayar dan paket top-up ditagih dalam USD melalui Dodo Payments (Merchant of Record). Perpanjangan otomatis dapat dibatalkan kapan saja di Tagihan Studio atau portal pelanggan Dodo. Langganan awal maupun paket top-up yang belum digunakan memenuhi syarat refund dalam 14 hari kalender—buka transaksi yang sudah selesai di Tagihan Studio lalu pilih \"Butuh bantuan dengan transaksi ini?\" untuk mengajukan permintaan terpandu (atau email support@kisalora.studio). Refund yang disetujui hanya kembali ke metode pembayaran awal dalam 3–15 hari kerja, dan referensi pelacakan bank (ARN/STAN/RRN) tampil di detail transaksi setelah diterbitkan.",
      href: "/id/refund-policy",
      locale: "id",
      topic: "faq",
      curated: true,
    },
    {
      id: "feature:safety:en",
      title: "AI Safety, Non-Impersonation & Acceptable Use",
      source: "Acceptable Use",
      text: "Kisalora runs automated pre-generation safety screening and strictly prohibits NSFW/adult content, CSAM, deepfakes, face-swapping, raw voice cloning, real-person or celebrity impersonation, unauthorized scraping, and IP infringement. Voice tools are for fictional production. Live Voice Changer, Dubbing and Lip Sync remain locked pending approval and require synthetic provenance.",
      href: "/en/acceptable-use",
      locale: "en",
      topic: "privacy",
      curated: true,
    },
    {
      id: "feature:safety:id",
      title: "Keamanan AI, Larangan Impersonasi & Aturan Penggunaan",
      source: "Aturan Penggunaan",
      text: "Kisalora menerapkan penyaringan keamanan otomatis sebelum generasi dan melarang keras konten NSFW/dewasa, CSAM, deepfake, face-swap, kloning suara mentah, peniruan orang nyata atau tokoh publik, scraping tanpa izin, serta pelanggaran hak cipta. Fitur suara diperuntukkan bagi cerita fiksi. Voice Changer, Dubbing, dan Lip Sync terkunci di produksi hingga persetujuan dan memerlukan provenance sintetis.",
      href: "/id/acceptable-use",
      locale: "id",
      topic: "privacy",
      curated: true,
    },
    {
      id: "feature:templates:en",
      title: "Creator Template Library (Free Community Templates)",
      source: "Studio Templates",
      text: "Kisalora is a first-party SaaS studio. Inside Studio, creators can publish and unlock moderated community templates for free. Template sharing does not use credits, payments, or creator payouts.",
      href: "/en/terms",
      locale: "en",
      topic: "workflow",
      curated: true,
    },
    {
      id: "feature:templates:id",
      title: "Pustaka Template Komunitas Gratis",
      source: "Template Studio",
      text: "Kisalora adalah platform SaaS pihak pertama. Di Studio, kreator dapat menerbitkan dan membuka template komunitas yang telah dimoderasi secara gratis, tanpa penggunaan kredit, pembayaran, atau pencairan kreator.",
      href: "/id/terms",
      locale: "id",
      topic: "workflow",
      curated: true,
    },
    {
      id: "feature:mcp:en",
      title: "MCP Server for AI Agents",
      source: "MCP Integration",
      text: "Connect external AI agents (Claude Code, Codex CLI, Antigravity) from Studio -> MCP Setup. Create a scoped personal token (read, write, generate) and copy the ready-to-run command with your real token auto-filled.",
      href: "/en/studio/mcp",
      locale: "en",
      topic: "mcp",
      curated: true,
    },
    {
      id: "feature:mcp:id",
      title: "Server MCP untuk AI Agent",
      source: "Integrasi MCP",
      text: "Anda dapat menghubungkan AI agent eksternal (Claude Code, Codex CLI, Antigravity) melalui menu Studio -> Setup MCP. Buat personal token sesuai izin (read, write, generate), lalu salin command siap pakai dengan token asli yang terisi otomatis.",
      href: "/id/studio/mcp",
      locale: "id",
      topic: "mcp",
      curated: true,
    },
    {
      id: "feature:avatar:en",
      title: "Edit Profile Avatar",
      source: "Account Settings",
      text: "Update your profile avatar in Studio Settings using the built-in circular crop, zoom, pan, rotate, flip, brightness, and contrast tools. Your avatar syncs automatically across the navbar, portfolio, creator page, and collaborator list.",
      href: "/en/studio/settings",
      locale: "en",
      topic: "avatar",
      curated: true,
    },
    {
      id: "feature:avatar:id",
      title: "Edit Avatar Profil",
      source: "Pengaturan Akun",
      text: "Anda dapat mengganti foto profil di Pengaturan Studio memakai editor bawaan (crop lingkaran, zoom, geser, putar, balik, kecerahan, dan kontras). Avatar otomatis tersinkron ke navbar, portofolio, halaman kreator, dan daftar kolaborator.",
      href: "/id/studio/settings",
      locale: "id",
      topic: "avatar",
      curated: true,
    },
    {
      id: "feature:tour:en",
      title: "Interactive Feature Tours",
      source: "Studio Guide",
      text: "Kisalora includes two guided spotlight tours: one for the Studio Hub and one inside each Project Workspace. Replay either tour anytime using the ? button in the top workspace bar.",
      href: "/en/studio",
      locale: "en",
      topic: "tour",
      curated: true,
    },
    {
      id: "feature:tour:id",
      title: "Tur Panduan Interaktif",
      source: "Panduan Studio",
      text: "Kisalora menyediakan dua tur panduan interaktif: satu untuk Studio Hub dan satu lagi di dalam ruang kerja proyek. Anda bisa memutar ulang tur kapan saja melalui tombol ? di bar atas ruang kerja.",
      href: "/id/studio",
      locale: "id",
      topic: "tour",
      curated: true,
    },
    {
      id: "feature:refs:en",
      title: "Consolidated Character Reference Sheets",
      source: "Character Consistency",
      text: "Each character uses 2 consolidated 16:9 reference sheets—a Master Sheet (face close-up plus headless front/back outfit turnaround) and an Accessories Sheet (flat-lay signature props and details)—saving credits and vision tokens while keeping AI generations consistent across shots and episodes.",
      href: "/en/studio",
      locale: "en",
      topic: "characters",
      curated: true,
    },
    {
      id: "feature:refs:id",
      title: "Lembar Referensi Karakter Terpadu",
      source: "Konsistensi Karakter",
      text: "Setiap karakter menggunakan 2 lembar referensi terpadu 16:9—Master Sheet (close-up wajah ditambah tampak depan & belakang kostum) dan Accessories Sheet (foto flat-lay seluruh properti & detail)—agar jauh lebih hemat kredit dan token sekaligus menjaga konsistensi hasil gambar dan video AI di tiap adegan.",
      href: "/id/studio",
      locale: "id",
      topic: "characters",
      curated: true,
    },
    {
      id: "feature:workflow:en",
      title: "Building Worlds, Stories & Exporting Videos",
      source: "Studio Workflow",
      text: "Create a universe project, design characters and locations with approved references, plan scenes and shots in the storyboard, add dialogue/voice and subtitles on the timeline, then render and export your episode as MP4.",
      href: "/en/studio",
      locale: "en",
      topic: "workflow",
      curated: true,
    },
    {
      id: "feature:workflow:id",
      title: "Alur Membuat Dunia, Cerita & Ekspor Video MP4",
      source: "Alur Kerja Studio",
      text: "Mulai dengan membuat proyek dunia kreatif di Studio, lalu rancang karakter dan lokasi beserta referensi yang disetujui. Susun adegan dan shot di storyboard, gabungkan klip, dialog, dan subtitle di timeline, lalu render dan ekspor sebagai video MP4.",
      href: "/id/studio",
      locale: "id",
      topic: "workflow",
      curated: true,
    },
    {
      id: "feature:privacy:en",
      title: "Privacy & Media Ownership",
      source: "Privacy & Security",
      text: "Your projects, characters, and generated media are stored privately by default and served only through authorized access. Nothing is made public unless you explicitly publish an item to your Creator Portfolio.",
      href: "/en/privacy",
      locale: "en",
      topic: "privacy",
      curated: true,
    },
    {
      id: "feature:privacy:id",
      title: "Privasi & Keamanan Data Proyek",
      source: "Privasi & Keamanan",
      text: "Semua proyek, karakter, dan media hasil generasi Anda disimpan secara privat secara bawaan dan hanya dapat diakses oleh akun yang berwenang. Karya tidak akan tampil publik kecuali Anda menerbitkannya sendiri ke Portofolio Kreator.",
      href: "/id/privacy",
      locale: "id",
      topic: "privacy",
      curated: true,
    },
  ];
}

let cachedStaticChunks: SupportChunk[] | null = null;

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

const KIND_LABELS_ID: Record<string, string> = {
  image: "Gambar",
  video: "Video",
  llm: "LLM & Naskah",
  audio: "Suara & Audio",
};

const KIND_LABELS_EN: Record<string, string> = {
  image: "Image",
  video: "Video",
  llm: "LLM & Storyboard",
  audio: "Voice & Audio",
};

async function loadPublicCatalogChunks(): Promise<SupportChunk[]> {
  try {
    return await cachedRead({
      namespace: "support",
      key: "dynamic-catalog",
      tags: [CacheTag.plans, CacheTag.aiModels, CacheTag.aiProviders],
      ttlSeconds: 600,
      staleSeconds: 120,
      l1TtlSeconds: 15,
      loader: async () => {
        const chunks: SupportChunk[] = [];
        const db = getDatabase();
        const [plans, models, providerAvailability] = await Promise.all([
          activePlanCatalog(),
          listModels(db),
          getProviderAvailabilityMap(db),
        ]);
        const enabledCodes = new Set(models.map((m) => m.code));
        for (const plan of plans) {
          const effectiveLimits = applyProviderFallbacksToPlanLimits(plan.limits, providerAvailability);
          const planName = plan.code.charAt(0).toUpperCase() + plan.code.slice(1);
          const priceEn = plan.priceCents === 0 ? "Free" : `$${(plan.priceCents / 100).toFixed(2)}/mo`;
          const priceId = plan.priceCents === 0 ? "Gratis" : `$${(plan.priceCents / 100).toFixed(2)}/bulan`;
          const modelCount = (effectiveLimits.allowedModelCodes ?? [])
            .filter((code) => enabledCodes.has(code) && modelPermittedByContentPolicy(code, true))
            .length;

          const renderDurationEn = effectiveLimits.maxRenderSeconds === null ? "unlimited duration" : `up to ${effectiveLimits.maxRenderSeconds}s`;
          const renderDurationId = effectiveLimits.maxRenderSeconds === null ? "durasi tanpa batas" : `maks ${effectiveLimits.maxRenderSeconds} dtk`;
          const renderCountEn = effectiveLimits.renders === null ? "Unlimited MP4 exports" : `${effectiveLimits.renders} MP4 exports/month`;
          const renderCountId = effectiveLimits.renders === null ? "Ekspor MP4 tanpa batas" : `${effectiveLimits.renders} ekspor MP4/bulan`;
          const renderEn = effectiveLimits.renders !== 0
            ? `${renderCountEn} (${renderDurationEn}, ${effectiveLimits.maxRenderHeight}p, ${effectiveLimits.renderWatermark ? "with Kisalora watermark" : "watermark-free"})`
            : "no MP4 exports";
          const renderId = effectiveLimits.renders !== 0
            ? `${renderCountId} (${renderDurationId}, ${effectiveLimits.maxRenderHeight}p, ${effectiveLimits.renderWatermark ? "dengan watermark Kisalora" : "tanpa watermark"})`
            : "tanpa ekspor MP4";
          const captionEn = effectiveLimits.aiAutoCaption && enabledCodes.has("audio-scribe")
            ? "AI Auto Caption included"
            : "AI Auto Caption requires a paid plan";
          const captionId = effectiveLimits.aiAutoCaption && enabledCodes.has("audio-scribe")
            ? "AI Auto Caption tersedia"
            : "AI Auto Caption khusus paket berbayar";

          const storageLabel = effectiveLimits.storageBytes < 1e9
            ? `${Math.round(effectiveLimits.storageBytes / 1e6)} MB`
            : `${Number((effectiveLimits.storageBytes / 1e9).toFixed(1))} GB`;

          chunks.push({
            id: `plan:${plan.code}:en`,
            title: `${planName} Plan (${priceEn})`,
            source: "Plans & Credits",
            text: `${effectiveLimits.credits} AI credits, ${storageLabel} storage, up to ${effectiveLimits.universes} projects, ${effectiveLimits.characters} characters, ${effectiveLimits.locations} locations, and ${effectiveLimits.stories} stories per project, ${renderEn}, ${captionEn}, and ${modelCount} AI models.`,
            href: "/en/studio/billing",
            locale: "en",
            topic: "plans",
            curated: true,
          });
          chunks.push({
            id: `plan:${plan.code}:id`,
            title: `Paket ${planName} (${priceId})`,
            source: "Paket & Kredit",
            text: `${effectiveLimits.credits} kredit AI, penyimpanan ${storageLabel}, hingga ${effectiveLimits.universes} proyek, ${effectiveLimits.characters} karakter, ${effectiveLimits.locations} lokasi, dan ${effectiveLimits.stories} cerita per proyek, ${renderId}, ${captionId}, dan ${modelCount} model AI.`,
            href: "/id/studio/billing",
            locale: "id",
            topic: "plans",
            curated: true,
          });
        }

        const byKind = new Map<string, string[]>();
        for (const m of models) {
          if (m.capabilities?.hiddenFromGenericPicker || PUBLIC_CHAT_EXCLUDED_MODELS.has(m.code)) {
            continue;
          }
          const list = byKind.get(m.kind) ?? [];
          list.push(`${m.displayName} (${m.credits} cr)`);
          byKind.set(m.kind, list);
        }
        for (const [kind, names] of byKind.entries()) {
          chunks.push({
            id: `models:${kind}:en`,
            title: `AI ${KIND_LABELS_EN[kind] ?? kind.toUpperCase()} Models`,
            source: "AI Model Catalog",
            text: `Available models: ${names.join(", ")}.`,
            href: "/en/studio",
            locale: "en",
            topic: "models",
            curated: true,
          });
          chunks.push({
            id: `models:${kind}:id`,
            title: `Model AI ${KIND_LABELS_ID[kind] ?? kind.toUpperCase()}`,
            source: "Katalog Model AI",
            text: `Model yang tersedia: ${names.join(", ")}.`,
            href: "/id/studio",
            locale: "id",
            topic: "models",
            curated: true,
          });
        }
        return chunks;
      },
    });
  } catch {
    // Graceful fallback when DB is unavailable in isolated unit tests
    return [];
  }
}

export async function getSupportKnowledgeBase(): Promise<SupportChunk[]> {
  const [staticChunks, dynamicChunks] = await Promise.all([
    loadStaticSupportChunks(),
    loadPublicCatalogChunks(),
  ]);
  return [...staticChunks, ...dynamicChunks];
}
