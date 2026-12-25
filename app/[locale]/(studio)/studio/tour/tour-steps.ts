import type { TourId } from "@/modules/universe/tours";
import { featurePageTourSteps, projectOverviewSteps } from "./project-tour-steps";

export type TourStep = {
  id: string;
  selector: string;
  titleEn: string;
  titleId: string;
  bodyEn: string;
  bodyId: string;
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
      titleEn: "Welcome to Kisalora Studio",
      titleId: "Selamat Datang di Kisalora Studio",
      bodyEn: "Resume your last opened universe or explore the seeded sample project right here.",
      bodyId: "Lanjutkan proyek terakhir yang dibuka atau jelajahi proyek contoh The Verdant Archive di sini.",
    },
    {
      id: "studio-create-project",
      selector: "[data-tour='studio-create-project']",
      titleEn: "Create a New Universe",
      titleId: "Buat Proyek Baru",
      bodyEn: "Start from blank, the demo universe, or a template—and pick English, Indonesian, or another story language.",
      bodyId: "Mulai dari kosong, proyek contoh, atau template—lalu pilih bahasa cerita Inggris, Indonesia, atau lainnya.",
    },
    {
      id: "studio-sidebar-nav",
      selector: "[data-tour='studio-sidebar-nav']",
      titleEn: "Organize Projects & Folders",
      titleId: "Atur Proyek & Folder",
      bodyEn: "Switch between All Projects, Favorites, Shared, Archived, Templates, and your private folders.",
      bodyId: "Berpindah antara Semua Proyek, Favorit, Dibagikan, Arsip, Template, dan folder pribadi Anda.",
    },
    {
      id: "studio-workspace-links",
      selector: "[data-tour='studio-workspace-links']",
      titleEn: "Portfolio & Jobs Queue",
      titleId: "Portofolio & Riwayat Jobs",
      bodyEn: "Publish selected previews to your creator portfolio and monitor AI generation or MP4 render jobs.",
      bodyId: "Terbitkan pratinjau proyek ke portofolio kreator dan pantau antrean generate AI maupun render MP4.",
    },
    {
      id: "studio-credits",
      selector: "[data-tour='studio-credits']",
      titleEn: "AI Credits, Plans & Vouchers",
      titleId: "Kredit AI, Paket & Voucher",
      bodyEn: "Track available AI credits, upgrade plans, or redeem promo vouchers such as KISALORA10.",
      bodyId: "Pantau sisa kredit AI, pilih paket langganan, atau pakai voucher promo seperti KISALORA10.",
    },
    {
      id: "studio-account-menu",
      selector: "[data-tour='studio-account-menu']",
      titleEn: "Avatar, Language & MCP Access",
      titleId: "Avatar, Bahasa & Akses MCP",
      bodyEn: "Edit your profile avatar, switch interface language, or create MCP tokens to connect external AI agents.",
      bodyId: "Edit avatar profil, ganti bahasa antarmuka, atau buat token MCP untuk menghubungkan AI agent eksternal.",
    },
  ],
  project: projectOverviewSteps,
  ...featurePageTourSteps,
};
