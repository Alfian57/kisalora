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
        "Sign in to your Kisalora account to access this workspace.",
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
        "Your account does not have access to this area. Return to your studio or contact support.",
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
        "The page you requested may have moved or been removed. Find your way back to Kisalora.",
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
        "We couldn't load this page. Try again in a moment or contact support.",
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
        "The studio is temporarily unavailable. Please check back shortly.",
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
        "Masuk dengan akun Kisalora untuk mengakses ruang kerja ini.",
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
        "Akun Anda tidak memiliki akses ke bagian ini. Kembali ke studio atau hubungi dukungan.",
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
        "Halaman yang Anda cari mungkin telah dipindahkan atau dihapus. Kembali untuk menjelajahi Kisalora.",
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
        "Halaman ini gagal dimuat. Coba lagi sebentar atau hubungi dukungan.",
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
        "Studio sedang tidak tersedia. Silakan periksa kembali sebentar lagi.",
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
