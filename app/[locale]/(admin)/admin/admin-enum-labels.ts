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
    case "MARKETPLACE":
    case "MARKETPLACE_SALE":
      return isId ? "Penjualan marketplace" : "Marketplace sale";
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
