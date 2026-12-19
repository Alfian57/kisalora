# UX/UI Specification

## Reference hierarchy
Use the approved PNG logo first, palette and live text from 02, actual hero illustration and sample assets from assets. Mockups under assets/mockups illustrate visual hierarchy and composition; they are not pixel-perfect specifications, and any mislabeled limit/text must be replaced by authoritative docs. Do not use screenshot images as the UI itself.

## Information architecture (localized /en or /id prefix)
| Path after locale | Page |
|---|---|
| / | Public landing |
| /#pricing | Plan cards, expandable limits comparison, and nearby FAQ. Old `/pricing` links redirect here. |
| /about, /privacy, /terms, /acceptable-use | Product/support/legal draft pages (review before publication) |
| /sign-in, /sign-up, /verify-email, /forgot-password, /reset-password | Auth |
| /onboarding | New user + universe choice |
| /studio | Dashboard / your universes |
| /studio/universes/new | Universe creation |
| /studio/universes/[id] | Universe overview |
| /studio/universes/[id]/characters, /characters/[characterId] | Character browse/editor |
| /studio/universes/[id]/world | Lore, locations, props and world style |
| /studio/universes/[id]/assets | Asset library |
| /studio/universes/[id]/stories, /stories/[storyId] | Story/storyboard |
| /studio/universes/[id]/stories/[storyId]/motion | Shot generation and clips |
| /studio/universes/[id]/stories/[storyId]/voice | Dialogue and voices |
| /studio/universes/[id]/stories/[storyId]/sequencer | Final composition |
| /studio/jobs | Generation/render/export jobs |
| /studio/settings | Profile/language/security/export |
| /studio/billing | Plans, credits, usage history, invoices |
| /admin | Admin dashboard, protected by server-side role |

Actual feature availability follows roadmap; unavailable routes should not pretend functionality. Routes may use nested template segments, preserve stable navigation.

## Landing page layout (desktop)

The current landing follows the selected Prisma hero with centered navigation and an oversized Kisalora wordmark over a full-bleed muted video loop. The studio opening groups its copy, a library interior clip, and three links to the storyboard in one viewport-height section. The storyboard keeps its title, scroll instructions, and monitor together as scrolling advances through three clips. Pre-production shows the character reference, production plays the riverside clip, and post-production shows the editing table. The full-height production stage keeps its heading in view while vertical scroll advances the phases horizontally on desktop and mobile. The closing section plays the lantern bridge clip. Pricing shows all four catalog plans at once and recommends Starter. In-page navigation scrolls smoothly. With reduced motion, anchor navigation is immediate, production stages stack vertically, and videos stay on still frames until requested. See [the current landing artwork](15-assets-and-design-references.md).

Refer to assets/mockups/landing-desktop.png.
1. Slim navigation: logo left, Features, How it works, Pricing, EN/ID switch, Sign in, Get started right. Mobile nav drawer.
2. Hero: full-width deep forest, cinematic portal image on right with dark left negative space. H1 and concise subtitle from 02 in live HTML; prominent gold CTA and secondary understated CTA. No fake claims or reviews. Use responsive typography and overlay.
3. Feature showcase: character → reference → world → scene → voice/video. Use selected demo art + real UI preview when implemented. Short value copy and clear benefits; avoid listing 20 AI models.
4. Three-step workflow: create a world; build your characters and story; bring it to life (generate or import).
5. Studio preview: real screenshot when product exists; mockup clearly marked concept if used at prototype stage. Show recurring character/scene, not unrelated illustrations.
6. Pricing preview (4 plans) + link to full compare, no inaccurate credit counts. Clarify shared credits not additive quotas.
7. FAQ: start free, own files, external AI tools, credits, consistency limits, voice rules, billing and cancellation.
8. Final CTA + footer: locale toggle, pricing, terms, privacy, acceptable use, contact. No fabricated social proof/trust badges.

Landing light content sections can use warm ivory; subtle gold/forest separators, avoid excessive decorative ornament.

## Dashboard / studio shell
Refer to assets/mockups/dashboard-desktop.png.
- Left forest sidebar containing logo, account/active universe switch, navigation (Overview, Characters, World, Assets, Stories, Motion, Voice, jobs), bottom settings/billing.
- Top toolbar breadcrumbs, relevant search if functional, job status indicator, credit balance, account dropdown. No decorative buttons.
- Main surface warm ivory, page title "Your universes", primary New universe action, cards with real project cover, title, last updated, quick stats; "Continue working" story/shot card, relevant jobs/usage.
- Empty state: "Create your first world" plus sample template. The dashboard mockup contains example illustrative numbers (including an inaccurate 100 GB storage figure); replace them with real seeded/server values from docs/05. No filler vanity charts. Show skeleton, error recovery, empty, quota-reached, offline and loading.
- Mobile: top nav/menu, single-column cards, clear actions; no forced horizontal overflow at 320px. Desktop editing prioritizes canvas, panel can collapse, use responsive drawer.

## Character Studio
Refer to assets/mockups/character-studio-desktop.png. Layout: left navigation, main area with portrait/name/tabs, reference gallery (front/profile/back/expressions), editable Identity/Appearance/Bio/reference selectors, right inspector when wide. Reference kit actions: upload, generate, approve, modify and versions. Quote displayed before AI generate. Separate "canonical identity" and mutable outfit/state in UI. Save explicit error/dirty state; no fake autosave.

## Storyboard / Motion
Refer to assets/mockups/storyboard-desktop.png. Main area story scenes in ordered list or accordion; selected scene shots in cards with preview, action/camera, duration, state/continuity warnings. Right inspector for references, prompt, model, duration, quote; bottom generate status when relevant. A scene can be created entirely manually. Motion page selects approved frame/shot, model and duration; explicit append new generation vs replace approval. Keyboard accessible reorder.

## Billing and generation dialogs
- Pricing rendered from canonical plan config; price/limits from server not hard-coded inconsistent UI.
- Before generation: chosen model, estimated exact credits, available balance, remaining credits, source reference, options and safety notes; confirm only if permitted.
- If no credits: keep editing possible; paid top-up CTA where allowed; show reason for quota restriction.
- Usage dashboard: monthly credits, purchased credits, pending reservations, storage bytes, cycle dates; ledger entries human-readable, actual transaction history, no sensitive metadata.
- Payment handling: redirect/embedded provider checkout, waiting for verified server event; cancel/retry UI; do not unlock on client redirect alone.
- Downgrade over quota: show retained data, download/export/delete allowed, blocked create action and reason.
- Accessibility: semantic forms, keyboard navigation/focus trap dialogs, ARIA live for generation status, reduced motion, alt text for art; localized error strings. Critical touch actions ≥44px; do not rely on color or icons alone.
