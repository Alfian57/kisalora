import "server-only";
import {
  ALLOWED_SUPPORT_HREFS,
  getSupportKnowledgeBase,
  type SupportChunk,
  type SupportLocale,
} from "./knowledge";

const SYNONYMS: Record<string, readonly string[]> = {
  harga: ["price", "pricing", "plan", "paket", "biaya", "cost", "credits", "kredit"],
  price: ["harga", "pricing", "plan", "paket", "biaya", "cost"],
  plan: ["paket", "tier", "explorer", "starter", "creator", "studio", "pricing"],
  paket: ["plan", "tier", "explorer", "starter", "creator", "studio", "harga"],
  voucher: ["diskon", "discount", "promo", "coupon", "kupon", "kisalora10"],
  diskon: ["voucher", "discount", "promo", "coupon", "kupon", "kisalora10"],
  model: ["ai", "kling", "seedance", "nano", "banana", "gpt", "claude", "gemini", "deepseek", "llm", "video", "image"],
  avatar: ["foto", "profil", "profile", "crop", "lingkaran", "circle", "picture"],
  foto: ["avatar", "profil", "profile", "crop"],
  mcp: ["agent", "codex", "claude", "antigravity", "token", "api"],
  karakter: ["character", "referensi", "reference", "slot", "front", "back", "side"],
  character: ["karakter", "reference", "referensi", "slot", "turnaround"],
  tour: ["panduan", "tutorial", "guide", "spotlight", "mulai"],
  panduan: ["tour", "guide", "tutorial", "help", "bantuan"],
  subtitle: ["dialog", "dialogue", "suara", "audio", "caption", "timeline"],
  kredit: ["credit", "credits", "balance", "saldo", "topup", "billing"],
  credit: ["kredit", "balance", "saldo", "topup", "billing"],
  billing: ["tagihan", "payment", "pembayaran", "invoice", "checkout", "voucher"],
  pembayaran: ["billing", "payment", "checkout", "tagihan"],
  render: ["export", "mp4", "video", "ekspor", "jobs", "queue"],
  ekspor: ["export", "render", "mp4", "video"],
  privasi: ["privacy", "keamanan", "security", "data", "private"],
  privacy: ["privasi", "security", "keamanan", "data"],
};

const STOP_WORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "are", "how", "what", "can", "you", "your",
  "yang", "dan", "untuk", "dengan", "dari", "ini", "itu", "bisa", "apa", "bagaimana", "cara", "saya", "di", "ke",
]);

export function tokenizeSupportQuery(text: string): string[] {
  const base = text
    .toLowerCase()
    .replace(/[^a-z0-9\s_-]/g, " ")
    .split(/\s+/)
    .filter((tok) => tok.length >= 2 && !STOP_WORDS.has(tok));
  const expanded = new Set<string>();
  for (const tok of base) {
    expanded.add(tok);
    const syns = SYNONYMS[tok];
    if (syns) {
      for (const s of syns) expanded.add(s);
    }
  }
  return [...expanded];
}

export function localizeSupportHref(href: string | undefined, locale: SupportLocale): string | undefined {
  if (!href) return undefined;
  const localized = href.replace(/^\/(?:en|id)(?=\/|$)/, `/${locale}`);
  return ALLOWED_SUPPORT_HREFS.has(localized) ? localized : undefined;
}

export function scoreSupportChunks(
  chunks: readonly SupportChunk[],
  query: string,
  locale: SupportLocale,
  topK = 5,
): SupportChunk[] {
  const tokens = tokenizeSupportQuery(query);
  if (tokens.length === 0) return [];

  const scored = chunks
    .filter((chunk) => chunk.locale === "both" || chunk.locale === locale)
    .map((chunk) => {
      const titleLower = chunk.title.toLowerCase();
      const textLower = chunk.text.toLowerCase();
      let score = 0;
      for (const token of tokens) {
        if (titleLower.includes(token)) score += 3.2;
        if (textLower.includes(token)) score += 1.0;
      }
      if (chunk.locale === locale) score += 0.5;
      return { chunk, score };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK)
    .map((item) => ({
      ...item.chunk,
      href: localizeSupportHref(item.chunk.href, locale),
    }));

  return scored;
}

export async function retrieveSupportContext(query: string, locale: SupportLocale, topK = 5) {
  const chunks = await getSupportKnowledgeBase();
  return scoreSupportChunks(chunks, query, locale, topK);
}
