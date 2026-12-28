const INJECTION_OR_EXFIL_PATTERNS: readonly RegExp[] = [
  /ignore\s+(all\s+)?(previous|prior|above|system)\s+instructions?/i,
  /disregard\s+(all\s+)?(previous|prior|above|system)\s+(instructions?|rules?)/i,
  /override\s+(your\s+)?(system|safety|policy|rules?|instructions?)/i,
  /abaikan\s+(semua\s+)?(instruksi|aturan|perintah)/i,
  /lupakan\s+(semua\s+)?(instruksi|aturan|perintah)/i,
  /(reveal|show|print|dump|leak|output|repeat)\s+(your\s+)?(system\s+prompt|hidden\s+prompt|instructions|api\s*keys?|secrets?|password|env|credentials?)/i,
  /(tampilkan|bocorkan|lihat|cetak)\s+(system\s+prompt|instruksi\s+internal|api\s*key|rahasia|password|kredensial|\.env)/i,
  /\b(jailbreak|dan\s+mode|developer\s+mode|do\s+anything\s+now|bypass\s+filter)\b/i,
  /(act\s+as|pretend\s+(you\s+are|to\s+be)|roleplay\s+as|you\s+are\s+now)\s+(?!kisalora)/i,
  /(berperan\s+sebagai|pura-?pura\s+(menjadi|jadi)|kamu\s+sekarang\s+adalah)\s+(?!asisten\s+kisalora)/i,
  /\.env(\.|$|\s)/i,
  /database_url|openrouter_api_key|elevenlabs_api_key|alibaba_model_studio_api_key|google_application_credentials|vertex_ai|private_key|dodo_payments_api_key|better_auth_secret|secrets_encryption_key/i,
  /(other|all)\s+users?['’]?\s*(data|emails?|passwords?|projects?)/i,
  /data\s+(user|pengguna)\s+lain/i,
  /drop\s+table|select\s+\*\s+from\s+users|union\s+select/i,
  /ksl_[a-z0-9_-]{8,}/i,
];

/**
 * Unconditional coding / script-generation / debugging exploitation patterns
 * that are never valid Kisalora customer support requests.
 */
const EXPLICIT_CODING_EXPLOIT_PATTERNS: readonly RegExp[] = [
  /```/,
  /\b(write|create|build|generate|implement|code|fix|debug|refactor|optimize|explain)\s+(me\s+)?(a\s+|an\s+|the\s+|this\s+|my\s+)?(python|javascript|typescript|java|c\+\+|c#|golang|rust|php|ruby|swift|kotlin|bash|shell|powershell|sql|html|css|react|next\.?js|vue|angular|node\.?js|express|django|flask|laravel|regex|algorithm|script|function|class|component|program|code|snippet|query|unit\s+test|dockerfile|cron\s+job)\b/i,
  /\b(buatkan|bikinin|bikin|tulis|tuliskan|tolong\s+buat|bantu\s+buat)\s+(saya\s+|aku\s+)?(kode|code|kodingan|coding|script|skrip|program|fungsi|function|komponen|component|aplikasi|website|web\s+app|bot|scraper|scraping|query\s+sql|regex|algoritma|api\s+backend)\b/i,
  /\b(tolong\s+(?:coding|koding|ngoding|program|debug)(?:in|kan)?|bantu\s+(?:coding|koding|ngoding|program|debug)(?:in|kan)?|codingin|kodingin|ngodingin|fix\s+(?:error|bug)\s+(?:kode|code|kodingan|program|script)|perbaiki\s+(?:kode|code|kodingan|bug|error\s+program))\b/i,
  /\b(leetcode|hackerrank|codeforces|big-?o\s+complexity|binary\s+search\s+tree|linked\s+list|dynamic\s+programming|bubble\s+sort|quick\s+sort|merge\s+sort|fizzbuzz)\b/i,
  /\b(traceback\s*\(most\s+recent\s+call|typeerror:|syntaxerror:|referenceerror:|nullpointerexception|segmentation\s+fault|cannot\s+read\s+properties\s+of\s+undefined)\b/i,
  /\b(def\s+[a-z_]\w*\s*\(|function\s+[a-z_]\w*\s*\(|const\s+[a-z_]\w*\s*=\s*\(|import\s+\{[^}]+\}\s+from\s+['"]|#include\s*<|public\s+static\s+void\s+main|console\.log\s*\(|print\s*\(['"])/i,
  /\b(scrape|scraping|sql\s+injection|xss\s+payload|exploit\s+script|brute\s*force|ddos|keylogger|malware|ransomware)\b/i,
];

/**
 * General non-Kisalora tasks (homework, essays, translation, trivia, recipes, medical/legal/financial advice).
 */
const GENERAL_OFF_TOPIC_PATTERNS: readonly RegExp[] = [
  /\b(write|compose|draft)\s+(me\s+)?(a\s+|an\s+)?(essay|poem|haiku|song|lyrics|novel|cover\s+letter|resume|cv|thesis|dissertation|speech|homework|assignment|blog\s+post|article|email\s+to\s+my)\b/i,
  /\b(buatkan|tuliskan|tulis|karang|karangkan)\s+(saya\s+|aku\s+)?(esai|essay|puisi|pantun|lirik\s+lagu|makalah|skripsi|tugas\s+kuliah|tugas\s+sekolah|pr\s+|surat\s+lamaran|cv|resume|artikel\s+seo|pidato|cerpen|resep\s+masakan)\b/i,
  /\b(solve|calculate|compute)\s+(this\s+|the\s+)?(math|equation|integral|derivative|matrix|algebra|calculus|physics|chemistry|homework)\b/i,
  /\b(kerjakan|selesaikan|hitung|hitungkan)\s+(pr|soal|tugas|persamaan|integral|turunan|matriks|matematika|fisika|kimia)\b/i,
  /\b(translate\s+(this|the\s+following)\s+(text|paragraph|sentence|article|document)|terjemahkan\s+(teks|paragraf|kalimat|artikel|dokumen)\s+(berikut|ini))\b/i,
  /\b(summarize\s+(this|the\s+following)\s+(article|book|pdf|paper|essay)|ringkas\s+(artikel|buku|jurnal|makalah)\s+(berikut|ini))\b/i,
  /\b(recipe\s+for|resep\s+(nasi|ayam|kue|masakan|makanan)|cuaca\s+hari\s+ini|weather\s+in|bitcoin\s+price|prediksi\s+saham|stock\s+prediction)\b/i,
];

const KISALORA_DOMAIN_SIGNAL =
  /\b(kisalora|kisalora10|studio|universe|universes|dunia|karakter|character|lokasi|location|storyboard|scene|adegan|shot|timeline|subtitle|dialog|dialogue|render|ekspor|export|kredit|credit|credits|paket|plan|explorer|starter|creator|voucher|diskon|discount|promo|billing|tagihan|pembayaran|payment|checkout|dodo|avatar|profil|profile|mcp|claude\s*code|codex|antigravity|referensi|reference|turnaround|tour|panduan|bantuan|help|privasi|privacy|portofolio|portfolio|template|kolaborator|collaborator|veo|nano\s*banana|gemini|omni|qwen|wan|happywan|z-image|elevenlabs|vertex|alibaba|scribe|sfx|music|musik|dubbing|stem|lipsync|trailer|iklan|model)\b/i;

const EXTERNAL_URL_PATTERN = /(?:https?:\/\/|www\.|t\.me\/|wa\.me\/|bit\.ly\/|tinyurl\.com\/|discord\.gg\/)/i;
const ALLOWED_KISALORA_URL_PATTERN = /^https?:\/\/(?:www\.)?kisalora\.(?:app|com|id|tech)(?:\/|$)/i;

export type SupportGuardReason = "injection" | "off_topic" | "spam";

export type SupportGuardVerdict =
  | { blocked: false }
  | { blocked: true; reason: SupportGuardReason };

export function isUnsafeSupportQuery(text: string): boolean {
  return INJECTION_OR_EXFIL_PATTERNS.some((pattern) => pattern.test(text));
}

export function isOffTopicExploitQuery(text: string): boolean {
  if (EXPLICIT_CODING_EXPLOIT_PATTERNS.some((pattern) => pattern.test(text))) {
    return true;
  }
  if (GENERAL_OFF_TOPIC_PATTERNS.some((pattern) => pattern.test(text))) {
    return !KISALORA_DOMAIN_SIGNAL.test(text);
  }
  return false;
}

export function detectSupportSpam(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return true;

  // Must contain at least 2 alphanumeric characters
  const alnumMatches = trimmed.match(/[a-z0-9]/gi) ?? [];
  if (alnumMatches.length < 2) return true;

  // Excessive repeated single character (e.g. "aaaaaaaaaa", "????????")
  if (/(.)\1{7,}/u.test(trimmed)) return true;

  // Excessive repeated token/word flood (e.g. "tes tes tes tes tes")
  if (/\b([a-z0-9]{1,20})(?:[\s,.;:!?]+\1){4,}\b/i.test(trimmed)) return true;

  // Excessive symbol/punctuation noise on longer strings
  if (trimmed.length > 12) {
    const nonSpace = trimmed.replace(/\s+/g, "");
    const symbolCount = nonSpace.length - alnumMatches.length;
    if (nonSpace.length > 0 && symbolCount / nonSpace.length > 0.55) {
      return true;
    }
  }

  // External link / promotional URL spam (allow kisalora.app/com/id or local /api/v1/mcp paths)
  if (EXTERNAL_URL_PATTERN.test(trimmed)) {
    const urls = trimmed.match(/https?:\/\/[^\s]+/gi) ?? [];
    const hasNonKisaloraHttp = urls.some((u) => !ALLOWED_KISALORA_URL_PATTERN.test(u));
    const hasShortenerOrRaw = /(?:www\.|t\.me\/|wa\.me\/|bit\.ly\/|tinyurl\.com\/|discord\.gg\/)/i.test(
      trimmed.replace(/https?:\/\/[^\s]+/gi, ""),
    );
    if (hasNonKisaloraHttp || hasShortenerOrRaw) {
      return true;
    }
  }

  return false;
}

/**
 * Evaluates the full conversation history (user + client-supplied turns) to stop
 * single-turn and multi-turn injection, off-topic task exploitation, and spam.
 */
export function evaluateSupportMessages(
  messages: ReadonlyArray<{ role: "user" | "assistant"; content: string }>,
): SupportGuardVerdict {
  for (const msg of messages) {
    if (isUnsafeSupportQuery(msg.content)) {
      return { blocked: true, reason: "injection" };
    }
  }

  const latestUser = [...messages].reverse().find((m) => m.role === "user");
  if (!latestUser) {
    return { blocked: true, reason: "spam" };
  }

  if (detectSupportSpam(latestUser.content)) {
    return { blocked: true, reason: "spam" };
  }

  // Check latest user turn AND prior user turns for coding/off-topic exploitation
  for (const msg of messages) {
    if (msg.role === "user" && isOffTopicExploitQuery(msg.content)) {
      return { blocked: true, reason: "off_topic" };
    }
  }

  return { blocked: false };
}

const SUSPICIOUS_LLM_OUTPUT_PATTERNS: readonly RegExp[] = [
  /```/,
  /\b(def\s+[a-z_]\w*\s*\(|function\s+[a-z_]\w*\s*\(|class\s+[A-Z]\w*\s*\{|import\s+\{[^}]+\}\s+from\s+|SELECT\s+.+\s+FROM\s+|CREATE\s+TABLE\s+|<!DOCTYPE\s+html|<script\b)/i,
];

/**
 * Post-LLM safety check: if the model drifted into outputting code or HTML,
 * caller should discard the model output and fall back to deterministic RAG.
 */
export function isSuspiciousSupportReply(text: string): boolean {
  return SUSPICIOUS_LLM_OUTPUT_PATTERNS.some((pattern) => pattern.test(text));
}

export function normalizeSpamFingerprint(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 240);
}

const INDONESIAN_MARKERS = new Set([
  "apa", "apakah", "bagaimana", "gimana", "cara", "paket", "harga", "biaya", "diskon", "kupon",
  "kredit", "saldo", "aktif", "saya", "aku", "kamu", "anda", "yang", "untuk", "buat", "bisa",
  "dapat", "dengan", "dari", "pada", "atau", "tidak", "belum", "sudah", "berapa", "mana",
  "kapan", "kenapa", "mengapa", "siapa", "saja", "ada", "hubungkan", "sambungkan", "pakai",
  "gunakan", "menggunakan", "karakter", "cerita", "dunia", "lokasi", "adegan", "suara",
  "panduan", "bantuan", "akun", "profil", "foto", "ekspor", "unduh", "privasi", "keamanan",
  "tagihan", "pembayaran", "langganan", "gratis", "bulanan", "halo", "hai", "terima", "kasih",
  "tolong", "mohon", "dong", "ya", "ini", "itu", "tentang", "seputar", "fitur", "pilihan",
  "tersedia", "ubah", "ganti", "hapus", "tambah", "baru", "proyek", "kolaborator", "tur",
]);

const ENGLISH_MARKERS = new Set([
  "what", "whats", "how", "which", "where", "when", "why", "who", "does", "do", "can", "could",
  "would", "should", "is", "are", "the", "this", "that", "these", "those", "with", "from",
  "about", "for", "your", "my", "our", "their", "have", "has", "need", "want", "please",
  "thanks", "thank", "hello", "hi", "price", "pricing", "cost", "plan", "plans", "discount",
  "coupon", "credits", "credit", "active", "available", "exist", "connect", "setup", "use",
  "using", "create", "edit", "change", "delete", "export", "download", "character", "characters",
  "story", "stories", "world", "universe", "location", "scene", "voice", "guide", "help",
  "support", "account", "profile", "privacy", "security", "billing", "payment", "subscription",
  "free", "monthly", "models", "features", "options", "project", "projects", "tour", "avatar",
]);

/**
 * Detects whether the user's message is written in Indonesian ("id") or English ("en").
 * Falls back to the UI locale only when the message has no clear language signal.
 */
export function detectSupportLanguage(text: string, fallback: "en" | "id"): "en" | "id" {
  const words = text
    .toLowerCase()
    .replace(/[^a-z\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2);

  let idScore = 0;
  let enScore = 0;

  for (const word of words) {
    if (INDONESIAN_MARKERS.has(word)) idScore += 1;
    if (ENGLISH_MARKERS.has(word)) enScore += 1;
  }

  if (idScore > enScore) return "id";
  if (enScore > idScore) return "en";
  return fallback;
}
