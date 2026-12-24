import type { TourId } from "@/modules/universe/tours";

export type TourStep = {
  id: string;
  selector: string;
  titleEn: string;
  titleId: string;
  bodyEn: string;
  bodyId: string;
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
  project: [
    {
      id: "project-switcher",
      selector: "[data-tour='project-switcher']",
      titleEn: "Project Switcher",
      titleId: "Pemindah Proyek",
      bodyEn: "Jump quickly between your universes without leaving the workspace.",
      bodyId: "Berpindah antar proyek dengan cepat tanpa keluar dari ruang kerja.",
    },
    {
      id: "project-kpis",
      selector: "[data-tour='project-kpis']",
      titleEn: "Universe Overview & Analytics",
      titleId: "Ringkasan & Analitik Proyek",
      bodyEn: "Monitor characters, locations, episodes, relationships, media storage, and recent jobs at a glance.",
      bodyId: "Pantau jumlah karakter, lokasi, episode, relasi, penyimpanan media, dan aktivitas terbaru secara ringkas.",
    },
    {
      id: "project-nav-ai",
      selector: "[data-tool='ai']",
      titleEn: "AI Studio & Model Groups",
      titleId: "AI Studio & Grup Model",
      bodyEn: "Pick specialized Image, Video, LLM, or Voice models grounded with automatic Universe RAG context.",
      bodyId: "Pilih model Gambar, Video, LLM, atau Suara sesuai kebutuhan dengan konteks RAG proyek otomatis.",
    },
    {
      id: "project-nav-characters",
      selector: "[data-tool='characters']",
      titleEn: "Characters & Turnaround Refs",
      titleId: "Karakter & Referensi Multi-Sudut",
      bodyEn: "Store front, back, side views, and body/outfit details so AI generations stay visually consistent.",
      bodyId: "Kelola tampak depan, belakang, samping, dan detail tubuh agar hasil generate AI selalu konsisten.",
    },
    {
      id: "project-nav-world",
      selector: "[data-tool='world']",
      titleEn: "World Codex & Places",
      titleId: "Codex Dunia & Peta Lokasi",
      bodyEn: "Document visual style, lore, rules, props, and places—used automatically as AI pre-prompt context.",
      bodyId: "Catat gaya visual, lore, aturan, properti, dan lokasi yang otomatis dijadikan konteks pre-prompt AI.",
    },
    {
      id: "project-nav-assets",
      selector: "[data-tool='assets']",
      titleEn: "Private Media Library",
      titleId: "Pustaka Media Privat",
      bodyEn: "Upload, organize, approve, version, and download images, videos, and audio safely.",
      bodyId: "Unggah, kelompokkan, setujui, kelola versi, dan unduh gambar, video, serta audio secara privat.",
    },
    {
      id: "project-nav-stories",
      selector: "[data-tool='stories']",
      titleEn: "Stories, Storyboard & Editor",
      titleId: "Cerita, Storyboard & Editor",
      bodyEn: "Plan episodes, generate LLM scene blueprints, sync dialogue subtitles, and edit on the multi-track timeline.",
      bodyId: "Susun episode, generate storyboard dengan LLM, sinkronkan dialog subtitle, dan edit di timeline multi-track.",
    },
  ],
};
