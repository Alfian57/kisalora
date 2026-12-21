# UX/UI Specification

## Reference hierarchy
Use the approved PNG logo first, palette and live text from 02, actual hero illustration and sample assets from assets. Mockups under assets/mockups illustrate visual hierarchy and composition; they are not pixel-perfect specifications, and any mislabeled limit/text must be replaced by authoritative docs. Do not use screenshot images as the UI itself.

## Information architecture (localized /en or /id prefix)
| Path after locale | Page |
|---|---|
| / | Public landing |
| /#pricing | Plan cards, expandable limits comparison, and nearby FAQ. Old `/pricing` links redirect here. |
| /about | Product introduction, example scene and Explorer sign-up |
| /support | Self-service help for accounts, projects, billing and portfolio reporting |
| /privacy, /terms, /acceptable-use | Draft policies with section links (review before publication) |
| /sign-in, /sign-up, /verify-email, /forgot-password, /reset-password | Auth |
| /onboarding | New user + universe choice |
| /studio | Project hub |
| /studio/universes/new | Blank project or Verdant Archive template |
| /studio/universes/[id] | Project overview |
| /studio/universes/[id]/characters | Character library, persona and references |
| /studio/universes/[id]/world | Lore, locations, props and world style |
| /studio/universes/[id]/assets | Asset library |
| /studio/universes/[id]/stories | Films, seasons and episodes |
| /studio/universes/[id]/stories/[storyId] | Storyboard, shot generation and dialogue |
| /studio/universes/[id]/stories/[storyId]?mode=script | Script and scene outline |
| /studio/universes/[id]/stories/[storyId]/sequencer | Timeline, mixer and MP4 export |
| /studio/jobs | Generation/render/export jobs |
| /studio/settings | Profile/language/security/export |
| /studio/billing | Plans, credits, usage history, invoices |
| /admin | Admin dashboard, protected by server-side role |

Actual feature availability follows roadmap; unavailable routes should not pretend functionality. Routes may use nested template segments, preserve stable navigation.

## Landing page layout

The landing header shows the gold portal emblem at the upper left, cropped in CSS from the approved logo. It links to the current locale’s home page. On short landscape screens the emblem sits beside the playback control. The hero retains its oversized Kisalora wordmark, centered desktop navigation and gold sign-up action. Portrait screens up to a 3:4 aspect ratio open on a vertical still with manual playback of the existing film. Wider screens play the muted loop when visible.

The [landing page positioning](02-brand-design-system.md#landing-page-positioning) comes through in the opening section after the hero. The library interior and three linked frames introduce a sample first episode of *The Verdant Archive*. The storyboard pins the preview and marks the active shot as the reader scrolls. Elara’s pendant illustrates how a creator can carry a visual detail into a later episode.

Below the hero, a repeating background pattern combines the ferns, crescent, pendant and filmstrip of *The Verdant Archive*. The tile scales down on narrow screens. Larger ornaments still mark individual sections, including Elara’s pendant beside the storyboard and the crescent in the closing panel. Plan cards and media previews use solid surfaces. The production artwork fades into the patterned background at the edges. See the [ornament assets](15-assets-and-design-references.md#usage).

The production stage holds each phase in view and transitions between complete panels as the reader scrolls. Visitors can also select any phase with the numbered buttons. Short screens and reduced-motion mode show the phases vertically. The four pricing cards show key limits, with video availability, monthly exports and continuity checks in the expandable comparison. Starter is the recommended preview. The closing section pairs the lantern bridge with the same sign-up action. With reduced motion, anchor navigation is immediate and videos wait for a playback request. See [the current landing artwork](15-assets-and-design-references.md).

Before the pricing cards, the landing compares the Starter preview with an example purchase of three separate monthly subscriptions. The Starter figure comes from the plan catalog. The comparison lists the roles, regular monthly prices, source links, and price check date for the selected plans. When updating the [external price snapshot](<../../app/[locale]/(marketing)/subscription-comparison.tsx>), verify all three official sources and update the check date.

### Original concept reference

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

## Authentication

The five auth routes share a warm ivory form pane with language navigation and links to Support and Privacy. The observatory artwork appears alongside the form on wide screens. The minimum password length is shown next to the field on registration and reset. An invalid reset link offers a path to request a new one. Registration automatically sends a six-digit code and opens email verification. A correct email/password sign-in returns an unverified user to the same page. It shows a masked address, an accessible one-time-code field, and a resend countdown. A valid code opens the intended local destination or the role-appropriate app. On sign-in, keyboard focus moves from email directly to password; the password visibility control and Forgot password link follow it. The password-change dialog tabs through current, new, and confirmation inputs before the visibility controls and save action. Seeded accounts that still have a temporary password land in their app shell with a forced password-change dialog.

Required password rotation uses a non-dismissible dialog over the role-appropriate app shell. Regular users see the actual inactive Studio project hub, with its normal navigation and empty state, without fetching or exposing private projects or usage data. Admins see a restricted admin shell without operational data or controls. Both backgrounds remain inert under a light, slightly blurred backdrop until password rotation succeeds. The dialog has localized input placeholders, visible password guidance, and a single save action.

## Project hub and workspace

The home view shows actual project covers, approved shot counts, last edits, and a link to continue the last visited production view. Creators can switch between grid and list views, search, sort, and organize accessible projects using personal folders and favorites. The Archive and Trash views provide recovery actions for owners. Folder deletion leaves its projects accessible. Project categories have dedicated routes: `/studio` for all projects and `/studio/favorites`, `/studio/shared`, `/studio/archived`, and `/studio/trash` for the other sidebar categories. Search, sort, grid/list layout, cursor pagination, and folder selection remain URL query state; changing category preserves search, sort, and layout, and resets cursor and folder.

The toolbar switches projects and episodes, opens account and job views, and shows the balance. The account menu's sign-out action includes an icon and opens a localized confirmation dialog; cancel leaves the session active, while confirming signs out. The production rail links media, characters, world, episodes, script, storyboard, edit, audio, and export. On narrow screens the rail becomes a drawer.

Each film or episode has an independent timeline. On desktop, resizable panels hold the media library, composition preview, and inspector above the timeline. On narrow screens the preview and timeline stay visible, and the media library and inspector open in dialogs. Timeline controls support both pointer and keyboard interaction. The export dialog previews the chosen range and lists previous renders.

## Character Studio
Refer to assets/mockups/character-studio-desktop.png. Layout: left navigation, main area with portrait/name/tabs, reference gallery (front/profile/back/expressions), editable Identity/Appearance/Bio/reference selectors, right inspector when wide. Reference kit actions: upload, generate, approve, modify and versions. Quote displayed before AI generate. Separate "canonical identity" and mutable outfit/state in UI. Save explicit error/dirty state; no fake autosave.

## Storyboard / Motion
Refer to assets/mockups/storyboard-desktop.png. Main area story scenes in ordered list or accordion; selected scene shots in cards with preview, action/camera, duration, state/continuity warnings. Right inspector for references, prompt, model, duration, quote; bottom generate status when relevant. A scene can be created entirely manually. Motion page selects approved frame/shot, model and duration; explicit append new generation vs replace approval. Keyboard accessible reorder.

## Billing and generation dialogs
- Studio uses compact native dialogs over a lightly blurred view of the current page for generation quotes, billing confirmations, moving a universe to the trash, and deleting storyboard items or dialogue lines. Escape and the cancel button dismiss the dialog while it is idle. A failed confirmation leaves the dialog open with an inline message.
- Pricing rendered from canonical plan config; price/limits from server not hard-coded inconsistent UI.
- Before generation: chosen model, estimated exact credits, available balance, remaining credits, source reference, options and safety notes; confirm only if permitted.
- If no credits: keep editing possible; paid top-up CTA where allowed; show reason for quota restriction.
- Usage dashboard: monthly credits, purchased credits, pending reservations, storage bytes, cycle dates; ledger entries human-readable, actual transaction history, no sensitive metadata.
- Payment handling: redirect/embedded provider checkout, waiting for verified server event; cancel/retry UI; do not unlock on client redirect alone.
- Downgrade over quota: show retained data, download/export/delete allowed, blocked create action and reason.
- Accessibility: semantic forms, keyboard navigation/focus trap dialogs, ARIA live for generation status, reduced motion, alt text for art; localized error strings. Critical touch actions ≥44px; do not rely on color or icons alone.
