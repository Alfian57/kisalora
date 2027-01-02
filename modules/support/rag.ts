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
  promo: ["voucher", "diskon", "discount", "kisalora10"],
  model: ["veo", "nano", "banana", "gemini", "omni", "qwen", "wan", "happywan", "z-image", "elevenlabs", "scribe", "vertex", "alibaba", "nexabot", "nexavids", "muse", "llm", "video", "image", "audio"],
  avatar: ["foto", "profil", "profile", "crop", "lingkaran", "circle", "picture"],
  foto: ["avatar", "profil", "profile", "crop"],
  mcp: ["agent", "codex", "claude", "antigravity", "token", "endpoint"],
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
  "does", "will", "have", "has", "about", "into", "more", "some", "there", "their", "they", "them",
  "yang", "dan", "untuk", "dengan", "dari", "ini", "itu", "bisa", "apa", "bagaimana", "cara", "saya",
  "di", "ke", "pada", "atau", "ada", "saja", "tidak", "buat", "mau", "ingin", "tolong", "dong", "ya",
]);

/**
 * Minimum grounded lexical relevance score required before invoking an LLM.
 * Queries scoring below this threshold are treated as out-of-scope and answered
 * deterministically at zero LLM cost.
 */
export const MIN_RAG_RELEVANCE_SCORE = 2.2;

export type ScoredSupportChunk = SupportChunk & {
  score: number;
};

export function extractWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s_-]/g, " ")
    .split(/\s+/)
    .filter((tok) => tok.length >= 2 && !STOP_WORDS.has(tok));
}

export function tokenizeSupportQuery(text: string): string[] {
  const base = extractWords(text);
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

function buildTokenCounts(text: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const word of extractWords(text)) {
    counts.set(word, (counts.get(word) ?? 0) + 1);
  }
  return counts;
}

export function localizeSupportHref(href: string | undefined, locale: SupportLocale): string | undefined {
  if (!href) return undefined;
  const localized = href.replace(/^\/(?:en|id)(?=\/|$)/, `/${locale}`);
  return ALLOWED_SUPPORT_HREFS.has(localized) ? localized : undefined;
}

export function scoreSupportChunksDetailed(
  chunks: readonly SupportChunk[],
  query: string,
  locale: SupportLocale,
  topK = 5,
): ScoredSupportChunk[] {
  const rawQueryWords = extractWords(query);
  if (rawQueryWords.length === 0) return [];

  const queryWordSet = new Set(rawQueryWords);
  const expandedTokens = tokenizeSupportQuery(query);
  if (expandedTokens.length === 0) return [];

  const localeFiltered = chunks.filter((chunk) => chunk.locale === locale);
  if (localeFiltered.length === 0) return [];

  // Pre-tokenize candidate chunks with whole-word matching (prevents "ai" matching "lain"/"detail")
  const prepared = localeFiltered.map((chunk) => {
    const titleCounts = buildTokenCounts(chunk.title);
    const sourceCounts = buildTokenCounts(chunk.source);
    const textCounts = buildTokenCounts(chunk.text);
    const allTokens = new Set<string>([
      ...titleCounts.keys(),
      ...sourceCounts.keys(),
      ...textCounts.keys(),
    ]);
    return { chunk, titleCounts, sourceCounts, textCounts, allTokens };
  });

  // Compute smoothed IDF across eligible chunks for each expanded token
  const docCount = prepared.length;
  const idf = new Map<string, number>();
  for (const token of expandedTokens) {
    let df = 0;
    for (const item of prepared) {
      if (item.allTokens.has(token)) df += 1;
    }
    idf.set(token, Math.log((docCount + 1) / (df + 1)) + 1);
  }

  // Optional 2-word phrase bonus from original query words
  const bigrams: string[] = [];
  for (let i = 0; i < rawQueryWords.length - 1; i += 1) {
    bigrams.push(`${rawQueryWords[i]} ${rawQueryWords[i + 1]}`);
  }

  const scored = prepared
    .map(({ chunk, titleCounts, sourceCounts, textCounts }) => {
      let score = 0;
      let matchedTokens = 0;

      for (const token of expandedTokens) {
        const isOriginal = queryWordSet.has(token);
        const weightMultiplier = isOriginal ? 1.0 : 0.65;
        const tokenIdf = idf.get(token) ?? 1;

        const titleHits = titleCounts.get(token) ?? 0;
        const sourceHits = sourceCounts.get(token) ?? 0;
        const textHits = textCounts.get(token) ?? 0;

        if (titleHits > 0 || sourceHits > 0 || textHits > 0) {
          matchedTokens += 1;
          const tfTitle = titleHits > 0 ? 3.2 : 0;
          const tfSource = sourceHits > 0 ? 1.4 : 0;
          const tfText = textHits > 0 ? Math.min(2.2, 1 + Math.log1p(textHits - 1)) : 0;
          score += (tfTitle + tfSource + tfText) * tokenIdf * weightMultiplier;
        }
      }

      if (matchedTokens === 0) {
        return { chunk, score: 0 };
      }

      const normalizedCombined = `${chunk.title} ${chunk.text}`.toLowerCase();
      for (const bg of bigrams) {
        if (normalizedCombined.includes(bg)) {
          score += 1.5;
        }
      }

      if (chunk.curated) {
        score += 1.8;
      }

      return { chunk, score };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score);

  // Deduplicate chunks with identical titles so the same heading never repeats
  const seenTitles = new Set<string>();
  const unique: ScoredSupportChunk[] = [];
  for (const item of scored) {
    const titleKey = item.chunk.title.toLowerCase().trim();
    if (seenTitles.has(titleKey)) continue;
    seenTitles.add(titleKey);
    unique.push({
      ...item.chunk,
      href: localizeSupportHref(item.chunk.href, locale),
      score: Math.round(item.score * 100) / 100,
    });
    if (unique.length >= topK) break;
  }

  return unique;
}

export function scoreSupportChunks(
  chunks: readonly SupportChunk[],
  query: string,
  locale: SupportLocale,
  topK = 5,
): SupportChunk[] {
  return scoreSupportChunksDetailed(chunks, query, locale, topK).map((item) => ({
    id: item.id,
    title: item.title,
    source: item.source,
    text: item.text,
    href: item.href,
    locale: item.locale,
    topic: item.topic,
    curated: item.curated,
  }));
}

export async function retrieveGroundedSupportContext(
  query: string,
  locale: SupportLocale,
  topK = 5,
): Promise<{
  snippets: ScoredSupportChunk[];
  topScore: number;
  isGrounded: boolean;
}> {
  const chunks = await getSupportKnowledgeBase();
  const scored = scoreSupportChunksDetailed(chunks, query, locale, topK);
  const topScore = scored[0]?.score ?? 0;
  return {
    snippets: scored,
    topScore,
    isGrounded: scored.length > 0 && topScore >= MIN_RAG_RELEVANCE_SCORE,
  };
}

export async function retrieveSupportContext(query: string, locale: SupportLocale, topK = 5) {
  const { snippets } = await retrieveGroundedSupportContext(query, locale, topK);
  return snippets;
}
