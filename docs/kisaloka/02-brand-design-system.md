# Brand & Design System

## Logo and direction
The approved logo is assets/brand/kisalora-logo-approved.png: a portal arch with open book pages at its base, small four-point star (imagination/creation), gold emblem and ivory wordmark on rich forest background. Keep the spelling **Kisalora** (uppercase K, lower-case remainder). Preserve proportions, clear space and approved symbol. The square app icon is a generated derivative; compare it to the approved logo. A production transparent/vector logo still needs faithful clean conversion; the attempted transparent derivatives had visible artifacts and are intentionally omitted. For final production vector artwork, faithfully redraw/trace and validate against the approved image (no visual rebrand).

Brand feel: modern fantasy, restrained cinematic wonder; roughly 50% modern SaaS, 30% cinematic fantasy, 20% organic/editorial. Landing page feels like stepping through a portal to a world of imagination. Studio is functional, clean and legible: consistent grid, clear navigation, space for images and timeline. No medieval clutter, role-playing-game chrome, purple, glowing neon, gratuitous badges, decorative numbering, excessive gradients or overuse of sparkles.

## Core palette (canonical)
| Token | Hex | Usage |
|---|---|---|
| forest-950 | #10251F | Brand background, nav, dark hero |
| forest-800 | #1D352D | Dark surface/sidebar/card |
| gold-400 | #D6B56E | Logo, emphasis, primary call to action on dark background |
| sage-400 | #8BAA91 | Secondary/accent, muted decorative color |
| ivory-100 | #F1EDE0 | Main text on dark, light surfaces |
| text-strong | #152820 | Proposed studio light primary text |
| text-muted | #55665B | Proposed studio light secondary text |
| surface-light | #FAF8F2 | Proposed studio workspace background |
| border-light | #DBE1D7 | Proposed studio light divider |
| danger | #B6493B | Destructive/error (with text) |
| success | #276447 | Success state (with text) |

Use gold backgrounds with forest text, not gold text on ivory for small copy. For contrast, actually test WCAG AA ratios: 4.5:1 normal text, 3:1 large text/UI boundaries. Use a separate muted readable color for text, never opacity-only warnings. Default studio light/ivory with dark forest sidebar and gold action accents. A dark studio variant may be added later. Color tokens implemented as Tailwind CSS v4 theme/CSS variables; avoid hardcoded repetition.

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

Show how a creator plans scenes, generates individual clips and reuses approved references across episodes. Explain where the work continues in a video editor. The [current export workflow](10-storage-media-rendering.md#implemented-media-slice) handles one clip per MP4. Keep plan limits, paid preview status and the need to review AI results visible. Avoid promises of automatic episode assembly or exact visual continuity.

Use the original demo artwork and live copy, links and controls. Treat mockups as visual references. Only describe available capabilities as ready to use. Reserve “Coming soon” for features supported by the roadmap. See the [landing layout](04-ux-ui-spec.md#landing-page-layout) and the localized copy in [English](../../messages/en.json) and [Indonesian](../../messages/id.json).
