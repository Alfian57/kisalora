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
- Landing desktop hero h1 ~52–68px, mobile ~36–44px, dashboard h1 ~28–32px, body 14–16px (comfortable 16 for long copy), captions ≥12px. Fluid sizing, avoid clipping Indonesian longer strings.

## UI tokens (proposed)
- 4px spacing base: 4/8/12/16/24/32/48/64/96. Dashboard margins 24–32px desktop, 16px mobile.
- Card radius 12–16px, controls 8–10px, minimal borders. Shadows subtle, primarily use borders.
- Sidebar approx 248px desktop, collapsible to icons; mobile drawer. Main content max width 1440px marketing; effortful editing uses available viewport.
- 44px accessible touch target; strong focus ring; hover, disabled, busy, error states; reduce motion.
- Icons Lucide, 18–22px normal; use text labels alongside icons where ambiguity exists.
- Asset previews show consistent aspect ratio and type/duration status; no placeholder walls where actual demo art exists.

## Copy and voice
Friendly, capable, calm, inspiring. Avoid AI hype and financial promises. Do not explain what an obvious control already says. Call product "studio" or "creative workspace"; no fantasy jargon for billing/settings.

| Purpose | English | Indonesian |
|---|---|---|
| Tagline / hero headline | Every world begins with a story. | Setiap dunia berawal dari sebuah kisah. |
| Hero subtitle | Create characters, build worlds, and bring your stories to life with AI. | Ciptakan karakter, bangun dunia, dan hidupkan kisahmu bersama AI. |
| Primary CTA | Create your first world | Ciptakan dunia pertamamu |
| Secondary CTA | Explore the studio | Jelajahi studio |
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

## Marketing content
Use assets/marketing/hero-forest-portal.png as background/illustrative media with left-side contrast overlay (responsive crop, no text baked in). Use demo character/world images to explain the workflow; avoid irrelevant stock images. Product screenshots/mockups are visual guides only. Recreate interface in HTML/CSS/React; use real live copy, links and buttons. If a feature is not implemented, do not show it as available; show "Coming soon" only when roadmap supports it or omit it.
