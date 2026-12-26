# Brand & Design System

## Logo and direction
The approved logo is `public/brand/kisalora-logo-approved.png` (and transparent wordmark `public/brand/kisalora-wordmark-transparent.png`): a portal arch with open book pages at its base, small four-point star (imagination/creation), antique gold emblem and ivory wordmark on a **Dark Studio obsidian matte (`#101214`)** with a subtle forest-green inner aura (`#192923`). Keep the spelling **Kisalora** (uppercase K, lower-case remainder). Preserve proportions, clear space and approved symbol. Square icons (`kisalora-icon-512.png`, `kisalora-studio-icon.png`, `app/apple-icon.png`) share the `#101214` dark studio background so they blend seamlessly into the studio and marketing headers. A transparent raster emblem (`kisalora-emblem-transparent.png`) is used for floating headers, error pages, OG cards, watermarks, and favicons.

Brand feel: modern fantasy, restrained cinematic wonder; roughly 50% modern SaaS, 30% cinematic fantasy, 20% organic/editorial. Landing page feels like stepping through a portal to a world of imagination. Studio is functional, clean and legible: consistent grid, clear navigation, space for images and timeline. No medieval clutter, role-playing-game chrome, purple, glowing neon, gratuitous badges, decorative numbering, excessive gradients or overuse of sparkles.

## Core palette (canonical — Dark Studio Primary + Forest Green Accents)
| Token | Hex | Usage |
|---|---|---|
| studio-bg / surface-primary | #101214 | Primary canvas across Studio, Marketing, Auth, Admin, Legal, and Error pages |
| studio-panel | #16191C | Cards, headers, sidebars, policy panels, dialogs |
| studio-raised | #1E2226 | Elevated interactive controls, form inputs, secondary buttons |
| studio-border | #2C3136 | Subtle dividers and borders |
| forest-950 / forest-800 | #10251F / #1D352D | Signature brand green accent: active nav pills, subtle atmospheric hero/banner glow, recommended card tint |
| sage-400 / studio-green | #8EC4A0 | Positive states, synced continuity badges, savings tags, subtle green accents |
| gold-400 / studio-accent | #DFBE78 | Logo emblem, emphasis, primary call to action on dark backgrounds (dark ink `#101412`) |
| ivory-100 / studio-text | #F1EFE7 | Main high-contrast text (>15:1 on `#101214`) |
| studio-muted | #A9B2B4 | Secondary readable text (>7:1 on `#101214`) |
| danger | #FF9486 | Destructive/error accent on dark surfaces (with text) |
| success | #8EC4A0 | Success state on dark surfaces (with text) |

Use gold backgrounds with dark `#101412` ink; never use purple anywhere. Maintain WCAG AA ratios: ≥4.5:1 normal text, ≥3:1 large text/UI boundaries. Color tokens live in `app/globals.css` and Tailwind CSS v4 theme variables; avoid hardcoded light-ivory fallbacks.

## Typography
- Editorial marketing headlines and logo-adjacent typography: Cormorant Garamond (regular/medium/semibold) with sensible serif fallback.
- Interface/body: Plus Jakarta Sans (400/500/600/700), fallback system-ui.
- Technical strings/IDs/code: JetBrains Mono, fallback monospace.
- Use next/font with compatible fonts or licensed local font files. Do not assume generated logo type is exactly one font. Separate logo image from live page text.
- The landing hero uses an oversized, fluid Kisalora wordmark. See the [landing layout](04-ux-ui-spec.md#landing-page-layout). Dashboard h1 ~28–32px, body 14–16px (comfortable 16 for long copy), captions ≥12px. Avoid clipping longer Indonesian strings.

## UI tokens (proposed)
- 4px spacing base: 4/8/12/16/24/32/48/64/96. Dashboard margins 24–32px desktop, 16px mobile.
- Card radius 12–16px, controls 8–10px, minimal borders. Shadows subtle, primarily use borders.
- Sidebar approx 248px desktop, collapsible to icons; mobile drawer. Main content max width 1440px marketing; effortful editing uses available viewport.
- 44px accessible touch target; strong focus ring; hover, disabled, busy, error states; reduce motion.
- Icons Lucide, 18–22px normal; use text labels alongside icons where ambiguity exists.
- Asset previews show consistent aspect ratio and type/duration status; no placeholder walls where actual demo art exists.

## Copy and voice
Friendly, capable, calm, inspiring. Avoid AI hype and financial promises. Do not explain what an obvious control already says. Use “studio” or “creative workspace” inside the product. Keep billing and settings language plain.

| Purpose | English | Indonesian |
|---|---|---|
| Brand tagline | Every world begins with a story. | Setiap dunia berawal dari sebuah kisah. |
| Landing hero subtitle | Build a world, create characters, and storyboard your first scene. | Bangun dunia, rancang karakter, dan susun adegan pertamamu. |
| Landing CTA | Create your first world | Buat dunia pertamamu |
| First section after the hero | AI video generator · Long-form video and series. | Generator video AI · Video panjang dan serial. |
| Sign in | Sign in | Masuk |
| Get started | Get started | Mulai sekarang |
| Pricing | Pricing | Harga |
| Your universes | Your universes | Dunia kreatifmu |
| New universe | New universe | Dunia baru |
| AI credits | AI credits | Kredit AI |
| Generation cost | Generation cost | Biaya generasi |
| Approve reference | Approve reference | Setujui referensi |
| Continuity warning | Continuity warning | Peringatan kontinuitas |
| Not enough credits | Not enough credits | Kredit tidak mencukupi |
| Download assets | Download assets | Unduh aset |

## Landing page positioning
On `/en` and `/id`, present Kisalora as an AI video generator for long-form stories and episodic series in the page metadata and first section after the hero. Keep the hero focused on the Kisalora name and the invitation to create a first world. This positioning is specific to the landing page.

Show how a creator plans scenes, generates individual clips and reuses approved references across episodes. Eligible plans can combine clips, dialogue and subtitles in the Studio timeline and export an episode, scene or selected range within plan limits. Keep paid preview status and the need to review AI results visible.

Use the original demo artwork and live copy, links and controls. Treat mockups as visual references. Only describe available capabilities as ready to use. Reserve “Coming soon” for features supported by the roadmap. See the [landing layout](04-ux-ui-spec.md#landing-page-layout) and the localized copy in [English](../../messages/en.json) and [Indonesian](../../messages/id.json).
