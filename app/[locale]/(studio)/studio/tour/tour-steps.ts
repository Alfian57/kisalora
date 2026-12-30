import type { TourId } from "@/modules/universe/tours";
import { featurePageTourSteps, projectOverviewSteps } from "./project-tour-steps";

export type TourPlacement = "top" | "bottom" | "left" | "right";

export type TourStep = {
  id: string;
  selector: string;
  titleEn: string;
  titleId: string;
  bodyEn: string;
  bodyId: string;
  placement?: TourPlacement;
};

export const tourTitles: Record<TourId, { en: string; id: string }> = {
  studio: { en: "Studio Hub", id: "Beranda Studio" },
  project: { en: "Project Overview", id: "Ikhtisar Proyek" },
  ai: { en: "AI Studio", id: "AI Studio" },
  characters: { en: "Characters", id: "Karakter" },
  relationships: { en: "Relationship Map", id: "Peta Hubungan" },
  places: { en: "World Places", id: "Peta Tempat" },
  world: { en: "World Codex", id: "Studio Dunia" },
  assets: { en: "Media Library", id: "Pustaka Media" },
  stories: { en: "Episodes & Films", id: "Episode & Film" },
  storyboard: { en: "Script & Storyboard", id: "Naskah & Storyboard" },
  sequencer: { en: "Video Editor", id: "Editor Video" },
};

export const tourSteps: Record<TourId, readonly TourStep[]> = {
  studio: [
    {
      id: "studio-hero",
      selector: "[data-tour='studio-hero']",
      placement: "bottom",
      titleEn: "Welcome to Kisalora Studio",
      titleId: "Selamat Datang di Kisalora Studio",
      bodyEn: "Resume your last opened universe or explore the sample project right here.",
      bodyId: "Lanjutkan proyek terakhir yang dibuka atau jelajahi proyek contoh Anda langsung di sini.",
    },
    {
      id: "studio-create-project",
      selector: "[data-tour='studio-create-project']",
      placement: "bottom",
      titleEn: "Create a New Universe",
      titleId: "Buat Proyek Baru",
      bodyEn: "Start from blank, the demo universe, or a template—and pick English, Indonesian, or another story language.",
      bodyId: "Mulai dari kosong, proyek contoh, atau template—lalu pilih bahasa cerita Inggris, Indonesia, atau lainnya.",
    },
    {
      id: "studio-sidebar-nav",
      selector: "[data-tour='studio-sidebar-nav']",
      placement: "right",
      titleEn: "Organize Projects & Templates",
      titleId: "Atur Proyek & Template",
      bodyEn: "Switch between All Projects, Favorites, Shared, Archived, and reusable Templates from this navigation.",
      bodyId: "Berpindah antara Semua Proyek, Favorit, Dibagikan, Arsip, dan Template yang dapat digunakan ulang dari menu ini.",
    },
    {
      id: "studio-workspace-links",
      selector: "[data-tour='studio-workspace-links']",
      placement: "right",
      titleEn: "Workspace Tools & Community",
      titleId: "Alat Ruang Kerja & Komunitas",
      bodyEn: "Access your Creator Portfolio, Creator Template Library, Team Workspaces, Jobs Queue, MCP Setup, Credit Referrals, and Support Tickets.",
      bodyId: "Akses Portofolio Kreator, Katalog Template Kreator, Ruang Kerja Tim, Antrean Proses, Pengaturan MCP, Referral Kredit, dan Tiket Dukungan.",
    },
    {
      id: "studio-credits",
      selector: "[data-tour='studio-credits']",
      placement: "bottom",
      titleEn: "AI Credits, Plans & Vouchers",
      titleId: "Kredit AI, Paket & Voucher",
      bodyEn: "Track available AI credits, upgrade plans, or redeem promo vouchers such as KISALORA10.",
      bodyId: "Pantau sisa kredit AI, pilih paket langganan, atau pakai voucher promo seperti KISALORA10.",
    },
    {
      id: "studio-account-menu",
      selector: "[data-tour='studio-account-menu']",
      placement: "bottom",
      titleEn: "Language, Avatar & Account",
      titleId: "Bahasa, Avatar & Akun",
      bodyEn: "Switch interface language between EN and ID, open billing or settings, update your avatar, or sign out.",
      bodyId: "Ganti bahasa antarmuka antara EN dan ID, buka tagihan atau pengaturan, perbarui avatar, maupun keluar dari akun.",
    },
  ],
  project: projectOverviewSteps,
  ...featurePageTourSteps,
};
