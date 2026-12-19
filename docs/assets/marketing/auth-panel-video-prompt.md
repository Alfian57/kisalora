# Kisalora · Prompt gambar & video untuk panel kiri halaman auth

Menggantikan gambar statis `public/marketing/landing/observatory-portrait.webp` di panel kiri halaman auth (`app/[locale]/(auth)/[flow]/auth.module.css`) agar tetap menampilkan **Elara dan dunianya (*The Verdant Archive*)**, namun dengan konsep, suasana, dan sudut pandang yang **berbeda total** dari hero landing page maupun video lain.

## Konsep: Elara by the Conservatory Window at Rainy Dusk

- **Subjek & suasana:** Potret interior sinematik sejajar mata — **Elara duduk tenang** di meja kayu ek dekat jendela lengkung tinggi berkaca timah (*leaded glass*) di dalam sudut botani *The Verdant Archive* saat senja hujan. Ia menatap lembut ke arah hutan pinus berkabut di luar jendela, ditemani cahaya hangat lampu kuningan, jurnal kulit tertutup, dan cangkir teh beruap tipis.
- **Pembeda dari semua aset lain:**
  - Bukan hero landing page / `observatory-portrait` (tebing luar ruang, observatorium jauh, langit badai emas).
  - Bukan `v01` (ruang baca kosong di pagi hari).
  - Bukan `v02` (Elara berdiri *side-profile* di tepi sungai).
  - Bukan `v03` (jembatan batu kosong di *blue hour*).
  - Bukan `shot-s02` (Elara menaiki tangga pintu perpustakaan).
  - Bukan `elara-study` (pelat ilustrasi kostum di atas kertas gelap) atau `archive-edit` (meja *overhead* dengan *filmstrip*).
- **Rasio target:** `3:4` (ideal untuk panel kiri auth desktop `0.9fr : 1fr`). Tetap aman di-*crop* ke `9:16` bila generator video hanya menyediakan `9:16` selama ruang gelap atas/bawah dijaga.

## File referensi untuk di-upload ke AI image generator

Unggah berurutan sesuai nomor agar AI menjaga konsistensi karakter & dunia tanpa menyalin komposisi aset lama:

1. [elara-character-sheet.png](../../demo/elara-character-sheet.png) — **referensi identitas & kostum Elara** (wajah, rambut pendek gelap bergelombang, jubah wol hijau zaitun bersulam emas, kemeja gading, gesper pohon kuningan, liontin ambar tetes air). *Hanya identitas & kostum, jangan tampilkan grid/latar krem.*
2. [verdant-archive-location.png](../../demo/verdant-archive-location.png) — **referensi dunia & arsitektur** (lengkungan kayu kuno berlumut yang menyatu dengan akar hidup, palet hijau hutan & emas antik). *Jangan menyalin tangga batu eksterior.*
3. [v03.png](video-references/v03.png) *(opsional)* — **referensi pencahayaan & kabut senja** (kabut hijau-biru lembut *blue-hour* tanpa warna ungu).

> **Jangan** upload `observatory-portrait.png`, `hero-forest-portal.png`, atau `v02.png` agar hasilnya tidak kembali mirip dengan hero tebing/observatorium atau adegan tepi sungai.

## Prompt AI image generator (Bahasa Inggris)

Simpan hasil terbaik sebagai `docs/assets/marketing/video-references/auth-elara-window.png` (digunakan sebagai *first frame* di generator video).

```text
Portrait 3:4 photorealistic cinematic live-action film still intended as the exact first frame of a calm looping background video for a creative studio sign-in page. Use image 1 strictly as identity, face, hair, and wardrobe reference for fictional adult woman Elara (no beige grid or studio backdrop). Use image 2 strictly as architectural material and botanical world reference for The Verdant Archive (no exterior stone steps or arched doorway entrance). Create a completely new, intimate indoor composition: Elara seated peacefully at a weathered dark-oak desk inside a secluded botanical conservatory alcove of The Verdant Archive at rainy dusk. Positioned slightly left of center in the upper-middle frame (head around y=30%, waist/desk around y=56%–64%), Elara is seen in a quiet side three-quarter profile facing right toward a tall, slender arched dark-timber leaded-glass window entwined with subtle living roots and damp moss. She has her exact short dark wavy hair, olive-green embroidered wool cloak draped softly over her shoulders with the brass tree clasp, ivory linen shirt, and small teardrop amber pendant catching a gentle rim of warm light. Her posture is calm and composed, one forearm resting naturally on the oak desk beside her closed brown leather-bound field journal, a wooden-and-brass fountain pen, and a matte forest-green stoneware teacup with faint translucent wisps of steam rising softly. On the desk edge sits an antique brushed-brass gooseneck lamp casting a steady, restrained amber-gold pool of light (#D6B56E) across her cloak edge, hands, and journal. Through the rain-streaked window glass (right half of frame, dotted with glistening droplets), misty towering pine-green forest silhouettes fade into calm blue-green dusk fog (#10251F) with zero bright sky hotspots. VERY IMPORTANT negative space for future web UI overlays: keep the TOP 15% as deep, uncluttered shadowed spruce-green wall and dark timber arch with zero highlights, and keep the BOTTOM 35% (65%–100% height) as deep, smooth, near-black forest-green shadow (#0C1210 to #10251F) across the shadowed front of the oak desk and foreground. 35mm lens, f/2.8 shallow depth of field, fine natural film grain, steady exposure. Color palette: deep forest green (#10251F, #1D352D), antique gold (#D6B56E), warm ivory highlights (#F1EDE0), muted sage (#8BAA91). No cliff, no mountain observatory, no river, no stone bridge, no purple, no magenta, no neon, no floating magic sparkles, no extra people, no text, no logos, no watermarks, no UI cards, no borders, no black bars.
```

### Negative prompt gambar (jika tersedia)

```text
cliff, mountain, ruined observatory, sunset clouds, sky horizon, riverbank, stone bridge, exterior library steps, overhead flat-lay, filmstrip, character sheet grid, beige background, standing back view, multiple people, deformed hands, extra fingers, purple, magenta, neon, glowing runes, sparkles, blown highlights, text, letters, signature, logo, watermark, frame border, letterbox, cartoon, 3d render look.
```

## Prompt AI video generator (Bahasa Inggris)

Gunakan `auth-elara-window.png` sebagai **frame pertama** (dan frame akhir bila generator mendukung *start/end frame*). Pengaturan: rasio `3:4` (atau `9:16` jika `3:4` tidak tersedia), durasi 5–6 detik, 24 fps, tanpa audio, *motion* rendah, *high reference adherence*.

```text
Use auth-elara-window.png as the exact first frame of a single seamless 6-second loop, silent, portrait 3:4 (or 9:16), 24 fps. Lock the camera completely on a tripod with zero pan, tilt, zoom, dolly, or reframing. Preserve Elara's exact face, short wavy dark hair, olive embroidered cloak, brass clasp, amber pendant, seated posture, and hand placement from start to finish. She sits still gazing quietly out through the rain-streaked window, with only a barely perceptible natural breathing motion in her shoulders. Keep the arched leaded-glass window, roots, dark oak desk, brushed-brass lamp, closed leather journal, fountain pen, and teacup completely fixed in place at a steady warm exposure with no flicker. Animate only subtle ambient details: (1) delicate raindrops slowly trickling down the outside of the window panes, (2) a faint, slow wisp of steam rising from the teacup and fading into the warm lamp light, and (3) a few tiny already-visible dust motes drifting slowly through the lamp glow. Keep the misty forest outside almost still and preserve the deep dark uncluttered top 15% and bottom 35% shadow areas for web UI overlays. Return smoothly to the original pose and frame by the end.
```

### Negative prompt video

```text
camera movement, pan, tilt, zoom, push-in, parallax, camera shake, cuts, rack focus, standing up, walking, turning head, talking, blinking erratically, facial drift, moving hands or fingers, opening journal, turning pages, flickering lamp, pulsing exposure, heavy storm, lightning, extra people, birds, magic sparks, purple tint, text, logo, watermark, black bars, audio.
```

## Rencana elemen overlay di atas background video

- **Atas kiri (zona gelap 0%–15%):** *Badge* studio minimal (mis. `Kisalora Studio` / ikon kecil) tanpa menyaingi header form di panel kanan.
- **Bawah (zona gelap 65%–100%):**
  - *Kicker* emas (`#D6B56E`) — misalnya `The Verdant Archive · Preview world`.
  - Headline serif (`Cormorant Garamond`, warna ivory `#F1EDE0`) — misalnya *"Setiap dunia berawal dari satu catatan."* / *"Every world begins with a single note."*
  - Deskripsi singkat 1–2 baris dengan kontras WCAG AA.
  - 3 penanda ringkas alur kerja: `Karakter` · `Storyboard` · `Klip & Suara` (bilingual mengikuti locale `/id` & `/en`).
- **Aksesibilitas:** tombol putar/jeda kecil serta *fallback* poster statis untuk `prefers-reduced-motion: reduce`.
