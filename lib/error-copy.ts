import type { Locale } from "@/i18n/routing";

export type ErrorCodeKind = "401" | "403" | "404" | "500" | "503";

export interface ErrorCopyEntry {
  statusLabel: string;
  kicker: string;
  title: string;
  description: string;
  primaryAction: string;
  secondaryAction: string;
  retryAction: string;
  referenceLabel: string;
  copiedLabel: string;
  copyLabel: string;
  studioAction: string;
}

const COPY: Record<Locale, Record<ErrorCodeKind, ErrorCopyEntry>> = {
  en: {
    "401": {
      statusLabel: "401 · Sign In Required",
      kicker: "401 · Authentication",
      title: "Sign in to enter this studio",
      description:
        "This workspace or creative record is private. Sign in with your verified Kisalora account to continue where you left off.",
      primaryAction: "Sign in",
      secondaryAction: "Return home",
      retryAction: "Try again",
      referenceLabel: "Reference ID",
      copiedLabel: "Copied",
      copyLabel: "Copy ID",
      studioAction: "Open Studio",
    },
    "403": {
      statusLabel: "403 · Access Restricted",
      kicker: "403 · Forbidden",
      title: "You do not have permission for this page",
      description:
        "Your current account role or workspace membership does not include access to this area. Switch accounts or return to your studio.",
      primaryAction: "Back to Studio",
      secondaryAction: "Contact support",
      retryAction: "Try again",
      referenceLabel: "Reference ID",
      copiedLabel: "Copied",
      copyLabel: "Copy ID",
      studioAction: "Open Studio",
    },
    "404": {
      statusLabel: "404 · Page Not Found",
      kicker: "404 · Uncharted Page",
      title: "This chapter does not exist",
      description:
        "The page you asked for may have moved, been archived, or never existed in this universe. Head back home or open your creative studio.",
      primaryAction: "Return to Kisalora",
      secondaryAction: "Visit support",
      retryAction: "Try again",
      referenceLabel: "Reference ID",
      copiedLabel: "Copied",
      copyLabel: "Copy ID",
      studioAction: "Open Studio",
    },
    "500": {
      statusLabel: "500 · Studio Interruption",
      kicker: "500 · Unexpected Error",
      title: "Something went wrong behind the scenes",
      description:
        "An unexpected server error interrupted this view. Your saved stories and assets remain safe — try reloading this section or share the reference ID with support.",
      primaryAction: "Try again",
      secondaryAction: "Return home",
      retryAction: "Retry view",
      referenceLabel: "Reference ID",
      copiedLabel: "Copied",
      copyLabel: "Copy ID",
      studioAction: "Open Studio",
    },
    "503": {
      statusLabel: "503 · Scheduled Maintenance",
      kicker: "503 · Maintenance Window",
      title: "Kisalora is undergoing brief maintenance",
      description:
        "We are applying system updates and verifying backups to keep your worlds and media safe. Please check back shortly.",
      primaryAction: "Check again",
      secondaryAction: "Return home",
      retryAction: "Refresh page",
      referenceLabel: "Reference ID",
      copiedLabel: "Copied",
      copyLabel: "Copy ID",
      studioAction: "Open Studio",
    },
  },
  id: {
    "401": {
      statusLabel: "401 · Perlu Masuk",
      kicker: "401 · Autentikasi",
      title: "Masuk terlebih dahulu untuk membuka studio ini",
      description:
        "Ruang kerja atau arsip kreatif ini bersifat privat. Masuk dengan akun Kisalora terverifikasi Anda untuk melanjutkan.",
      primaryAction: "Masuk",
      secondaryAction: "Kembali ke beranda",
      retryAction: "Coba lagi",
      referenceLabel: "ID Referensi",
      copiedLabel: "Disalin",
      copyLabel: "Salin ID",
      studioAction: "Buka Studio",
    },
    "403": {
      statusLabel: "403 · Akses Terbatas",
      kicker: "403 · Dilarang",
      title: "Anda tidak memiliki izin untuk halaman ini",
      description:
        "Peran akun atau keanggotaan ruang kerja Anda saat ini tidak mencakup area ini. Kembali ke studio atau hubungi dukungan jika merasa ini keliru.",
      primaryAction: "Kembali ke Studio",
      secondaryAction: "Hubungi dukungan",
      retryAction: "Coba lagi",
      referenceLabel: "ID Referensi",
      copiedLabel: "Disalin",
      copyLabel: "Salin ID",
      studioAction: "Buka Studio",
    },
    "404": {
      statusLabel: "404 · Halaman Tidak Ditemukan",
      kicker: "404 · Halaman Tak Ditemukan",
      title: "Bab ini belum tertulis",
      description:
        "Halaman yang Anda cari mungkin telah dipindahkan, diarsipkan, atau tidak ada di dunia ini. Kembali ke beranda atau buka studio kreatif Anda.",
      primaryAction: "Kembali ke Kisalora",
      secondaryAction: "Buka dukungan",
      retryAction: "Coba lagi",
      referenceLabel: "ID Referensi",
      copiedLabel: "Disalin",
      copyLabel: "Salin ID",
      studioAction: "Buka Studio",
    },
    "500": {
      statusLabel: "500 · Gangguan Studio",
      kicker: "500 · Kesalahan Tak Terduga",
      title: "Terjadi gangguan di balik layar",
      description:
        "Kesalahan server menghentikan tampilan ini sementara. Cerita dan aset Anda yang tersimpan tetap aman — muat ulang halaman ini atau sertakan ID referensi ke tim dukungan.",
      primaryAction: "Coba lagi",
      secondaryAction: "Kembali ke beranda",
      retryAction: "Muat ulang tampilan",
      referenceLabel: "ID Referensi",
      copiedLabel: "Disalin",
      copyLabel: "Salin ID",
      studioAction: "Buka Studio",
    },
    "503": {
      statusLabel: "503 · Pemeliharaan Terjadwal",
      kicker: "503 · Jendela Pemeliharaan",
      title: "Kisalora sedang dalam pemeliharaan singkat",
      description:
        "Kami sedang menerapkan pembaruan sistem dan memverifikasi cadangan agar dunia serta media Anda tetap aman. Silakan periksa kembali sebentar lagi.",
      primaryAction: "Periksa lagi",
      secondaryAction: "Kembali ke beranda",
      retryAction: "Muat ulang",
      referenceLabel: "ID Referensi",
      copiedLabel: "Disalin",
      copyLabel: "Salin ID",
      studioAction: "Buka Studio",
    },
  },
};

export function getErrorCopy(locale: Locale, code: ErrorCodeKind): ErrorCopyEntry {
  return COPY[locale][code];
}

export function detectLocaleFromPath(pathname?: string | null): Locale {
  if (!pathname) return "en";
  const normalized = pathname.trim().toLowerCase();
  if (normalized === "/id" || normalized.startsWith("/id/")) return "id";
  return "en";
}

export function extractErrorDigest(error: unknown): string | null {
  if (
    typeof error === "object" &&
    error !== null &&
    "digest" in error &&
    typeof error.digest === "string" &&
    error.digest.trim().length > 0
  ) {
    return error.digest.trim().slice(0, 64);
  }
  return null;
}
