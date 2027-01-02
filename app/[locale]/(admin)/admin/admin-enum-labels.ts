export const VOUCHER_LOG_STATUSES = ["REDEEMED", "RESERVED", "RELEASED", "REFUNDED"] as const;

function fallbackHumanize(raw: string): string {
  const words = raw.trim().toLowerCase().split(/[._\-\s]+/).filter(Boolean);
  if (!words.length) return raw;
  return words.map((word, index) => (index === 0 ? word[0]!.toUpperCase() + word.slice(1) : word)).join(" ");
}

export function voucherLogStatusLabel(status: string, isId: boolean): string {
  switch (status.toUpperCase()) {
    case "REDEEMED":
      return isId ? "Digunakan" : "Redeemed";
    case "RESERVED":
      return isId ? "Dipesan" : "Reserved";
    case "RELEASED":
      return isId ? "Dilepas" : "Released";
    case "REFUNDED":
      return isId ? "Dikembalikan" : "Refunded";
    default:
      return fallbackHumanize(status);
  }
}

export function paymentModeLabel(mode: string, isId: boolean): string {
  switch (mode.toLowerCase()) {
    case "mock":
      return isId ? "Simulasi" : "Simulation";
    case "test":
      return isId ? "Uji coba" : "Test";
    case "live":
      return isId ? "Langsung" : "Live";
    case "legacy":
      return isId ? "Lama" : "Legacy";
    default:
      return fallbackHumanize(mode);
  }
}

export function billingIntervalLabel(interval: string, isId: boolean): string {
  switch (interval.toLowerCase()) {
    case "month":
      return isId ? "bulanan" : "monthly";
    case "year":
      return isId ? "tahunan" : "yearly";
    default:
      return fallbackHumanize(interval);
  }
}

export function itemKindLabel(kind: string, isId: boolean): string {
  switch (kind.toLowerCase()) {
    case "subscription":
      return isId ? "Langganan" : "Subscription";
    case "topup":
      return "Top-up";
    default:
      return fallbackHumanize(kind);
  }
}

export function referralStatusLabel(status: string, isId: boolean): string {
  switch (status.toUpperCase()) {
    case "ATTRIBUTED":
      return isId ? "Terhubung" : "Attributed";
    case "PENDING_MATURATION":
      return isId ? "Menunggu verifikasi" : "Pending maturation";
    case "HOLD_REVIEW":
      return isId ? "Ditahan untuk tinjauan" : "Held for review";
    case "REWARDED":
      return isId ? "Hadiah diberikan" : "Rewarded";
    case "CLAWED_BACK":
      return isId ? "Ditarik kembali" : "Clawed back";
    case "REJECTED":
      return isId ? "Ditolak" : "Rejected";
    default:
      return fallbackHumanize(status);
  }
}

export function creditResetRunStatusLabel(status: string, isId: boolean): string {
  switch (status.toUpperCase()) {
    case "QUEUED":
      return isId ? "Antrean" : "Queued";
    case "RUNNING":
      return isId ? "Berjalan" : "Running";
    case "COMPLETED":
      return isId ? "Selesai" : "Completed";
    case "FAILED":
      return isId ? "Gagal" : "Failed";
    default:
      return fallbackHumanize(status);
  }
}

export function creditSourceLabel(source: string, isId: boolean): string {
  switch (source.toUpperCase()) {
    case "WELCOME":
      return isId ? "Kredit sambutan" : "Welcome credits";
    case "SUBSCRIPTION":
      return isId ? "Langganan" : "Subscription";
    case "TOPUP":
    case "TOP_UP":
      return "Top-up";
    case "ADJUSTMENT":
    case "ADMIN_ADJUSTMENT":
      return isId ? "Penyesuaian admin" : "Admin adjustment";
    case "REFERRAL":
    case "REFERRAL_REWARD":
      return isId ? "Hadiah referral" : "Referral reward";
    case "RESET":
    case "SCHEDULED_RESET":
      return isId ? "Reset terjadwal" : "Scheduled reset";
    default:
      return fallbackHumanize(source);
  }
}

export function creditLedgerTypeLabel(type: string, isId: boolean): string {
  switch (type.toUpperCase()) {
    case "GRANT":
      return isId ? "Pemberian" : "Grant";
    case "RESERVE":
      return isId ? "Reservasi" : "Reserve";
    case "COMMIT":
      return isId ? "Terpakai" : "Committed";
    case "RELEASE":
      return isId ? "Dikembalikan" : "Released";
    case "EXPIRE":
      return isId ? "Kedaluwarsa" : "Expired";
    case "ADJUSTMENT":
      return isId ? "Penyesuaian" : "Adjustment";
    default:
      return fallbackHumanize(type);
  }
}

export function providerHealthLabel(status: string, isId: boolean): string {
  switch (status.toUpperCase()) {
    case "CONNECTED":
      return isId ? "Terhubung" : "Connected";
    case "NOT_CONFIGURED":
      return isId ? "Belum dikonfigurasi" : "Not configured";
    case "AUTH_FAILED":
      return isId ? "Autentikasi gagal" : "Auth failed";
    case "RATE_LIMITED":
      return isId ? "Batas tarif tercapai" : "Rate limited";
    case "UNREACHABLE":
      return isId ? "Tidak dapat dijangkau" : "Unreachable";
    case "ERROR":
      return isId ? "Galat" : "Error";
    default:
      return fallbackHumanize(status);
  }
}

export const AI_PROVIDER_LOG_STATUSES = ["SUCCESS", "ERROR", "TIMEOUT", "BLOCKED"] as const;
export const AI_PROVIDER_LOG_CATEGORIES = ["media", "llm", "audio_tool", "health_check"] as const;
export const AI_PROVIDER_LOG_RANGES = ["24h", "7d", "30d", "90d", "all"] as const;

export function aiProviderLogStatusLabel(status: string, isId: boolean): string {
  switch (status.toUpperCase()) {
    case "SUCCESS":
      return isId ? "Berhasil" : "Success";
    case "ERROR":
      return isId ? "Gagal" : "Error";
    case "TIMEOUT":
      return isId ? "Timeout" : "Timeout";
    case "BLOCKED":
      return isId ? "Diblokir" : "Blocked";
    default:
      return fallbackHumanize(status);
  }
}

export function aiProviderLogStatusTone(status: string): "success" | "warning" | "danger" | "neutral" {
  switch (status.toUpperCase()) {
    case "SUCCESS":
      return "success";
    case "TIMEOUT":
    case "BLOCKED":
      return "warning";
    case "ERROR":
      return "danger";
    default:
      return "neutral";
  }
}

export function aiProviderLogCategoryLabel(category: string, isId: boolean): string {
  switch (category.toLowerCase()) {
    case "media":
      return isId ? "Generasi Media" : "Media Generation";
    case "llm":
      return isId ? "LLM & Vision" : "LLM & Vision";
    case "audio_tool":
      return isId ? "Audio & Suara" : "Audio & Voice";
    case "health_check":
      return isId ? "Tes Koneksi & Kredit" : "Health & Credits";
    default:
      return fallbackHumanize(category);
  }
}

export function aiProviderLogModeLabel(mode: string, isId: boolean): string {
  if (mode.toLowerCase() === "live") return "Live";
  if (mode.toLowerCase() === "mock") return isId ? "Mock" : "Mock";
  return fallbackHumanize(mode);
}

export function aiProviderLogRangeLabel(range: string, isId: boolean): string {
  switch (range) {
    case "24h":
      return isId ? "24 jam terakhir" : "Last 24 hours";
    case "7d":
      return isId ? "7 hari terakhir" : "Last 7 days";
    case "30d":
      return isId ? "30 hari terakhir" : "Last 30 days";
    case "90d":
      return isId ? "90 hari terakhir" : "Last 90 days";
    case "all":
      return isId ? "Semua waktu" : "All time";
    default:
      return range;
  }
}

export function aiProviderLogFeatureLabel(feature: string, isId: boolean): string {
  switch (feature.toLowerCase()) {
    case "character":
      return isId ? "Karakter" : "Character";
    case "world":
      return isId ? "Dunia" : "World";
    case "place":
      return isId ? "Lokasi" : "Location";
    case "scene":
    case "scene_blueprint":
      return isId ? "Blueprint Scene" : "Scene Blueprint";
    case "shot":
      return "Shot";
    case "editor":
      return "Editor";
    case "trailer":
      return "Trailer";
    case "audio-lab":
      return "Audio Lab";
    case "auto_caption":
    case "auto-caption":
      return isId ? "Auto Caption" : "Auto Caption";
    case "dialogue_reconcile":
      return isId ? "Rekonsiliasi Dialog" : "Dialogue Reconcile";
    case "voice_promote":
      return isId ? "Promosi Suara" : "Voice Promote";
    case "expand_prompt":
      return isId ? "Prompt Expander" : "Prompt Expander";
    case "sketch_to_shots":
      return "Sketch-to-Shots";
    case "visual_consistency":
      return isId ? "Konsistensi Visual" : "Visual Consistency";
    case "keyframe_qa":
      return "Keyframe QA";
    case "audio_audit":
      return isId ? "Audit Audio" : "Audio Audit";
    case "support_chat":
      return isId ? "Chat Bantuan" : "Support Chat";
    case "admin_health_check":
      return isId ? "Tes Koneksi Admin" : "Admin Connection Test";
    case "admin_key_check":
      return isId ? "Cek Kredit Kunci" : "Key Credit Check";
    default:
      return fallbackHumanize(feature);
  }
}

export function aiProviderLogOperationLabel(operation: string, isId: boolean): string {
  switch (operation.toLowerCase()) {
    case "connection_test":
      return isId ? "Tes Koneksi" : "Connection Test";
    case "credit_check":
      return isId ? "Cek Kunci / Kredit" : "Key / Credit Check";
    case "scribe_stt":
      return "Scribe Speech-to-Text";
    case "voice_create":
      return isId ? "Buat Suara Kustom" : "Create Custom Voice";
    case "tts":
      return "Text-to-Speech";
    case "sfx":
      return isId ? "Efek Suara (SFX)" : "Sound Effects (SFX)";
    case "music":
      return isId ? "Musik AI" : "AI Music";
    case "lipsync":
      return "Lip Sync";
    case "dubbing":
      return "AI Dubbing";
    case "stem_separation":
      return "Stem Separation";
    case "audio_isolation":
      return "Audio Isolation";
    case "voice_changer":
      return "Voice Changer";
    case "voice_design":
      return "Voice Design";
    case "vertex_llm":
    case "alibaba_llm":
    case "nexabot_llm":
    case "mock_llm":
      return "LLM Completion";
    case "vertex_image":
    case "alibaba_image":
    case "nexabot_premium_image":
      return isId ? "Generasi Gambar" : "Image Generation";
    case "vertex_veo":
    case "vertex_omni":
    case "alibaba_video":
    case "nexabot_omni_video":
    case "nexabot_premium_video":
      return isId ? "Generasi Video" : "Video Generation";
    default:
      return fallbackHumanize(operation);
  }
}

export function formatLatencyMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return "—";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(ms >= 10_000 ? 1 : 2)} s`;
  const totalSec = Math.round(ms / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}m ${secs}s`;
}

export function formatBytesCompact(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes <= 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
