# UX/UI Specification

## Reference hierarchy
Use the approved PNG logo first, palette and live text from 02, actual hero illustration and sample assets from assets. Mockups under assets/mockups illustrate visual hierarchy and composition; they are not pixel-perfect specifications, and any mislabeled limit/text must be replaced by authoritative docs. Do not use screenshot images as the UI itself.

## Information architecture (localized /en or /id prefix)
| Path after locale | Page |
|---|---|
| / | Public landing (includes Regional Display Currency selector in `/#pricing`) |
| /#pricing | Plan cards, Regional Display Currency bar (`USD/IDR/EUR/GBP/SGD/MYR`), expandable limits comparison, and nearby FAQ. Old `/pricing` links redirect here. |
| /about | Product introduction, example scene and Explorer sign-up |
| /support | Self-service help for accounts, projects, billing, public email support, and portfolio reporting |
| /privacy, /terms, /refund-policy, /acceptable-use | Effective legal policies (Privacy, Terms, Refund Policy, Acceptable Use) with section links |
| /sign-in, /sign-up, /verify-email, /forgot-password, /reset-password | Auth |
| /onboarding | Standalone onboarding wizard outside `(studio)` chrome (goal cards with generated Forest/Gold/Ivory WebP artwork, discovery & creator profile survey, bilingual toggle, automatic welcome sample project) |
| /studio | Project hub |
| /studio/template-library | Creator Template Library browse, free unlock, and personal template publishing |
| /studio/teams | Organization / Team Workspaces (create teams, invite/accept tokens, link/unlink projects) |
| /studio/templates | Personal and official project templates library + Portable Project Pack ZIP import |
| /studio/universes/new | Redirects to `/studio` (dialog-based project creation; preserves `?templateId`/`?template`/`?folder` query parameters; Portable Project Pack ZIP import lives on `/studio/templates`) |
| /studio/universes/[id] | Project analytics dashboard (4-stage Production Workflow Pipeline, KPIs, quota meters, shot/media/episode/worldbuilding charts, and direct project actions) |
| /studio/universes/[id]/settings | Dedicated project settings and Creative Theme Customization (owner-only) |
| /studio/universes/[id]/characters | Character library, detailed persona studio and references |
| /studio/universes/[id]/relationships | Interactive drag-and-drop character relationship graph and bond stories |
| /studio/universes/[id]/places | Dedicated places library, detailed place profiles, and interactive drag-and-drop place connection map |
| /studio/universes/[id]/world | Detailed world codex (visual style, regions, organizations, cultures, history, rules, power systems, props, lore) |
| /studio/universes/[id]/assets | Asset library |
| /studio/universes/[id]/stories | Films, seasons and episodes |
| /studio/universes/[id]/stories/[storyId] | Storyboard, shot generation and dialogue |
| /studio/universes/[id]/stories/[storyId]?mode=script | Script and scene outline |
| /studio/universes/[id]/stories/[storyId]/sequencer | Timeline, mixer and MP4 export |
| /studio/jobs | Generation jobs, private MP4 export history, and async ZIP Export queue (`?view=exports`) |
| /studio/portfolio | Manage the public creator profile and separate text previews |
| /studio/settings | Profile, language, security, self-service Account Data Export & Account Deletion |
| /studio/billing | Plans, Regional Display Currency selector, credit top-ups, credits, usage history, invoices |
| /admin | Operational overview (includes disk/backup/storage health alerts and `RECONCILIATION` job release/recover controls) |
| /admin/accounts | Account lookup and credit operations |
| /admin/plans | Plan versions, product mapping, and activation |
| /admin/templates | Manage official global project templates (draft/publish/snapshot/custom starter) |
| /admin/models | Versioned generation model settings |
| /admin/billing-reviews | Payment reconciliation and compensation |
| /admin/moderation | Portfolio comment/report moderation and Creator Template Library listing moderation |

Actual feature availability follows roadmap; unavailable routes should not pretend functionality. Routes may use nested template segments, preserve stable navigation.

## Loading states

Kisalora strictly separates **full-screen branded loading screens** from **dynamic component skeletons**:

1. **Full-screen loading screens (`PageLoading` in `app/loading-state.tsx`)**:
   - Uses a full-viewport charcoal Studio surface (`#101214`) with the transparent gold Kisalora portal emblem (`48×48`), a localized `role="status"` label, and a thin indeterminate gold progress bar (stationary in `prefers-reduced-motion: reduce`). After hydration it upgrades to the browser’s native `<dialog>` top layer.
   - **Mandatory wherever no persistent app shell is mounted yet, or for a full-screen cover** — **never replace these with skeletons**:
     - Landing page opening-scene cover (`HeroVideo` in `app/[locale]/(marketing)/hero-video.tsx` when desktop autoplay waits >200 ms, dismissed on playback, error, cancellation, or after 2.2 s).
     - Root locale route transitions (`app/[locale]/loading.tsx`).
     - Persistent app/workspace shell entry boundaries before chrome mounts (`app/[locale]/(studio)/layout.tsx`, `app/[locale]/(studio)/studio/universes/[id]/layout.tsx`, `app/[locale]/(admin)/admin/layout.tsx`).
     - Standalone full-viewport routes outside persistent Studio/Admin chrome (`app/[locale]/(auth)/[flow]/page.tsx` outer `<Suspense>`, `app/[locale]/onboarding/layout.tsx` and `loading.tsx`, `app/[locale]/(marketing)/invitations/[token]/page.tsx`, `app/[locale]/(marketing)/creators/[slug]/loading.tsx`, `app/[locale]/(marketing)/creators/[slug]/[projectSlug]/loading.tsx`, and `app/[locale]/(marketing)/creators/[slug]/creator-shell.tsx`).

2. **Dynamic component & in-shell content skeletons (`ContentSkeleton` in `app/content-skeleton.tsx`, `app/studio-skeletons.tsx`, and feature skeletons)**:
   - **Only** used for dynamic components and content regions inside an **already-rendered page or persistent shell**:
     - In-page dynamic sections (landing header account action, landing dynamic plan catalog/pricing, inner auth form fields inside the rendered split auth layout, admin moderation queue).
     - Client-fetched dynamic widgets (tables, lists, search results, chat threads, analytics panels, credit quote breakdowns, history timelines, media previews, model dropdown triggers, sequencer media bin and export list).
     - In-shell `<main>` route transitions inside an already-mounted `<StudioRoot>`, `<ProjectWorkspace>`, or `<AdminShell>`, keeping the real navbar and sidebar visible.
   - **Guardrail**: Do not introduce full-screen shell or auth-screen skeletons (e.g., `AppShellSkeleton`, `AuthCardSkeleton`) in place of `PageLoading`.

## Landing page layout

The landing header uses the transparent gold portal emblem at the upper left. It links to the current locale’s home page. On short landscape screens the emblem sits beside the playback control. The hero retains its oversized Kisalora wordmark, centered desktop navigation and gold sign-up action. Portrait screens up to a 3:4 aspect ratio open on a vertical observatory still with manual playback. Wider screens start the muted loop when visible if reduced motion is off. If autoplay waits more than 200 ms for the first frame, the full-screen loader covers the landing content. Playback, failure, or cancellation dismisses it. After 2.2 seconds of waiting, the still and hero actions return so the page can be used while the video continues to load.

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

The five auth routes share a split layout in the Studio palette. On wide screens, the Elara clip fills the left pane from the top to the bottom of the viewport and plays silently when the page is visible. The Kisalora home link, brand tagline, and playback control sit over the clip. The right pane centers the form and places language navigation in its top-right corner. On narrow screens, a shorter preview spans the width above the form and starts on its poster. Users who prefer reduced motion also see the poster first. Inline errors and successful code resends use a labeled message with a status icon.

The minimum password length is shown next to the field on registration and reset. An invalid reset link offers a path to request a new one. Registration automatically sends a six-digit code and opens email verification. A correct email/password sign-in returns an unverified user to the same page. It shows a masked address, an accessible one-time-code field, and a resend countdown. A valid code opens the intended local destination or the role-appropriate app. On sign-in, keyboard focus moves from email directly to password. The password visibility control and Forgot password link follow it. The password-change dialog tabs through current, new, and confirmation inputs before the visibility controls and save action. Seeded accounts that still have a temporary password land in their app shell with a forced password-change dialog.

Required password rotation uses a non-dismissible dialog over the role-appropriate app shell. Regular users see the actual inactive Studio project hub, with its normal navigation and empty state, without fetching or exposing private projects or usage data. Admins see the restricted overview in the Admin shell. Its sidebar and navbar match the Studio palette. The restricted view provides no operational data or working navigation. Both backgrounds remain inert under a light, slightly blurred backdrop until password rotation succeeds. The dialog has localized input placeholders, visible password guidance, and a single save action.

## Project hub and workspace

The home view shows actual project covers, approved shot counts, last edits, and a link to continue the last visited production view. Creators can switch between grid and list views, search, sort, and organize accessible projects using personal folders and favorites. The Archive view provides recovery and permanent deletion actions for owners; active projects can also be deleted permanently with confirmation (no Trash/Recycle Bin view). Folder deletion leaves its projects accessible. Project categories have dedicated routes: `/studio` for all projects and `/studio/favorites`, `/studio/shared`, and `/studio/archived` for the other sidebar categories. Search, sort, grid/list layout, cursor pagination, and folder selection remain URL query state. Changing category preserves search, sort, and layout, and resets cursor and folder. Search uses a shared 300 ms debounce and updates the current URL automatically. Changing the search or filter resets the pagination position while preserving other selections. Search controls stay mounted during result updates so typing and keyboard focus are retained, including in the ticket list and Sequencer media library. Discrete filter and layout changes create navigable history entries.

The toolbar switches projects and episodes, offers `Ctrl+K` / `⌘+K` Universe Quick-Jump search, opens account and job views, and shows the balance. The account menu's sign-out action includes an icon and opens a localized confirmation dialog; cancel leaves the session active, while confirming signs out. The project rail prioritizes the core serial production workflow (`Overview`, `Characters`, `Episodes`, `Media`, `AI Studio`) with secondary worldbuilding and promo tools (`Relationships`, `Places`, `World`, `Trailer & Ads`) tucked under a collapsible `Lore & More` progressive disclosure that auto-expands when any secondary route is active, alongside `Team` and `Settings` in the owner footer. The Studio Hub sidebar similarly keeps project views and `Jobs` visible immediately while grouping secondary workspace utilities (`Templates`, `Template Library`, `Teams`, `Portfolio`, `MCP`, `Referrals`, `Support Tickets`) under a collapsible `More tools` section that auto-expands when active. On narrow screens the rail becomes a drawer.

In Storyboard, the `Image-First Workflow` bar exposes `1-Image Storyboard Sheet (~7 cr · 2–6 shots)` and `Play Animatic (0 cr)` directly above shot production controls, with specialized director/previs dialogs collapsed under `Director & Previs Tools`. In the Sequencer, timelines open in **Simple (4 tracks)** mode (`C1`, `V1`, `A1`, `A2` plus any track containing clips) with essential serial-cutting controls and a one-click toggle to **Pro (11 tracks)** for the full multi-track layout and advanced tools. Task-scoped AI model pickers auto-select the recommended unlocked model and keep all relevant models transparently visible with real names, tier tags (`Draft`/`Standard`/`Pro`), credit costs, and one-line "best for" guidance.

### Unified Tooltips, Badge-Free UI, and SEO
- **Unified Accessible Tooltips (`app/studio-tooltip.tsx`)**: All icon-only buttons, compact controls, collapsed sidebar items, and contextual indicators across Marketing, Auth, Studio, Sequencer, Support Chat, and Admin use a single portal-rendered, `<dialog>` top-layer-safe, keyboard-accessible `<Tooltip>` (`role="tooltip"`, `aria-describedby`, `Escape` dismiss, warm hover group, optional shortcut keycap) instead of native `title=` attributes or ad-hoc CSS pseudo-elements.
- **Badge-Free Visual Language**: New and updated Studio views avoid rounded pill badges (`border-radius: 999px`) in favor of clean typographic `·`-separated metadata, colored status text, left-accented rectangular tags, and structured sections within the approved forest/gold/ivory palette (no purple).
- **SEO & Discoverability (`lib/seo.ts`)**: Public localized routes under `/en` and `/id` (landing, `/about`, `/support`, legal pages, and opt-in public `/creators/[slug]` portfolios) emit canonical URLs, `hreflang` alternates (`en`, `id`, `x-default` -> `/en`), dynamic PNG Open Graph & Twitter cards (`/og` + `opengraph-image.tsx` + `twitter-image.tsx`), JSON-LD structured data (`Organization`, `WebSite`, `SoftwareApplication`, `FAQPage`, `ProfilePage`), dynamic `robots.ts`, `sitemap.ts`, `manifest.ts`, root icons, and a localized `not-found.tsx`. Private `/studio`, `/admin`, and auth routes declare `noindex, nofollow`.

Hub pages use the same Studio content frame, including Billing, Referrals, MCP, Settings, and Team Workspaces. Referral history and operational job, payment, and token statuses use localized text. Billing interval (`?interval=month|year`) and MCP agent (`?agent=claude|codex|antigravity`) are URL choices, as is the Places map/list view (`?view=map|list`). MCP configuration instructions open from an accessible info button. Project and media-library views share grid/list controls in `?layout=grid|list`. Media type, folder, source, tag, approval, and archive filters use URL parameters. Places and Relationships use `?q=`, `?category=`, and `?story=` for their local collections; Places also supports `?type=`, `?view=map|list`, and the selected place or connection in the URL. Local searches in reference pickers, project/episode switchers, Quick Jump, and AI context panels use scoped query keys so they do not overwrite the main collection search. Studio hub empty states share a dashed panel, a plain green icon, a short title, and optional guidance. The icon itself has no background or border. Template Library uses catalog and personal listing tabs in `?tab=browse|mine`, with search in `?q=` and page navigation in `?page=`. Tickets store status and search in `?status=` and `?q=`, show a single empty results state when no ticket is selected, and emphasize the selected ticket with the Studio forest-green selection surface, a uniform sage-tinted border, and stronger subject text. Ticket message cards use uniform borders. Referral rewards use a comparison table, milestones use progress indicators, and code editing and claiming open in dialogs.

Team creation, joining, member invitations and project linking, MCP token creation, account deletion, project collaboration invitations, public showcase editing, voice profile creation and versioning, and episode creation use the shared Studio dialog. The episode creation action sits in the episode library toolbar. Showcase editing retains optional cover, video, and gallery selections and confirms visibility changes. Empty stage icons are plain, and thumbnail controls use the shared tooltip. Trailer presets show the selected description and stack with history on narrow screens.

Each film or episode has an independent timeline. On desktop, resizable panels hold the Media/Text/Effects/Stickers/AI library, interactive composition preview (with direct transform handles, safe-zone/social guides, zoom, aspect ratio, FPS selector, and canvas background selector), and tabbed inspector (Basic, Mask & Key, Color, Speed, Effects, Motion, Audio FX, and Audio Mixer) above the timeline. On narrow screens the preview and timeline stay visible, and the library and inspector open in dialogs. Timeline controls support Select & Razor split tools, In/Out loop playback, J/K/L shuttle, markers & beat detection, clip grouping & color labels, multi-select, marquee selection, context menus, keyframe diamonds, draggable fade handles, clickable cut-boundary transition markers, cursor-centered wheel zoom, and keyboard shortcuts. The export dialog previews the chosen range, displays the Explorer top-right watermark policy when applicable, and lists previous renders.

## Form fields

Data-entry forms and dialogs use the shared field caption. Required fields show a small red dot and optional fields display localized optional text. Text, numeric, and multiline inputs have contextual placeholders. Select menus use meaningful initial values or an explicit empty choice when a selection is needed. Search, sorting, navigation, and editing toolbar controls keep their compact labels. Existing server-side validation remains authoritative.

## Standalone error pages

The localized 401, 403, 404, 500, and 503 pages share a full-viewport layout with a prominent error code, a concise explanation, and recovery actions. Their layout sits outside the Studio, Admin, and marketing navigation. The pages use the forest, gold, and ivory palette with open space and no enclosing card or status badge. When a reference ID is available, it appears as plain text with a copy action. Unknown localized root routes and unavailable public creator profiles return a standalone HTTP 404 response with the same visual direction.

## Admin, Jobs, and creator portfolio

Admin uses a sticky navbar, a collapsible desktop sidebar, and a mobile navigation drawer. Admin pages share the Studio palette, typographic hierarchy, cards, and form states. The overview emphasizes key metrics and groups operational activity, provider spend, storage, and webhook events. Operational lists and the account credit ledger are visible in their panels. Operational statuses and payment mode appear as text. The catalog shows active plans separately from inactive versions and uses wide dialogs for plan limits and draft creation. The moderation queue uses compact tabs with counts and stores the active queue in `?tab=comments` or `?tab=reports`. An unspecified or unknown tab opens Comments, or Reports when only the reports queue has items.

Admin summary cards line up their labels, primary values, and secondary context. Provider costs and storage use matching two-by-two panels on desktop. Each cost estimate sits beside the budget for the same period. Queue totals and timestamps have dedicated positions in their lists. Counts and measurements use localized units in cards, plan limits, ledgers, and moderation tabs. The account detail groups balances and metadata in one panel. Model settings use rows with identity, base credits, availability, and publish controls that wrap with the available content width. The plan dialogs group seven entries each under Projects, Quota and rendering, and Features. Their columns stack on narrow screens. Billing reviews separate payment details from the resolution form and show both the full provider payment ID and, when available, the payment intent ID. Billing and moderation empty states explain what appears in each queue.

Global search sits to the left of the navbar controls, next to the brand area. Desktop uses a field and mobile uses an icon that opens a dialog. Ctrl+K or Command+K opens it. It lists localized Admin pages immediately and searches accounts by name or email after two characters. Arrow keys move among results, Enter opens the selected result, and Escape closes the search. An account result opens its detail view with plan, balance, ledger, and credit operations. Only the account ID appears in the detail URL. Accounts opens with the latest 20 accounts in a horizontally scrollable, semantic table containing identity, role, plan, email verification, account status, join date, and moderation actions. Its compact search field accepts a name or email, and the status filter and pagination narrow the list. The Appeals and Registration settings tabs show the appeal queue and disposable-email policy. Ban and review dialogs require reasons. Account details include ban history. The navbar switches language while retaining the current section. The account menus in Admin and Studio offer sign-out and allow accounts with a password credential to change it. Voluntary password changes keep the current page open after success.

The localized `/account-banned` auth page displays the restriction reason, expiry or permanent status, one appeal form, submitted appeal status and any admin decision note. Refreshing the page after access is restored shows the latest resolved restriction and a return-to-Studio action.

Toast notifications stack vertically in the bottom-right corner. Each new notification appears at the bottom and moves older visible notifications upward. Each notification can be dismissed individually.

Jobs groups generation, MP4 render, and ZIP export histories in URL-backed tabs, with consistently sized job cards and localized text statuses. Generation and MP4 histories use cursor navigation. Active rows refresh from their existing status endpoints. The user can request cancellation of generation or retry a failed render using the saved inputs where eligible. Completed output links use the private asset route. Portable ZIP remains available from the project asset library.

Portfolio places the saved profile visibility indicator beside the profile identity. Community portfolios and personal showcases use URL-backed tabs with consistent cover previews, typography, and empty states. The public page shows the separately published title and preview text. When the signed-in owner views their own creator page or project showcase, it uses the Studio hub shell with Portfolio selected; visitors keep the public marketing shell. Visibility changes ask for confirmation. Making the profile private hides every preview and making it public again reveals any previews that are still marked published.

## Character Studio
Refer to assets/mockups/character-studio-desktop.png. Layout: left navigation, main area with portrait/name/tabs, reference gallery (front/profile/back/expressions), editable Identity/Appearance/Bio/reference selectors, right inspector when wide. Reference kit actions: upload, generate, approve, modify and versions. Quote displayed before AI generate. Separate "canonical identity" and mutable outfit/state in UI. Save explicit error/dirty state; no fake autosave.

## Storyboard / Motion
Refer to assets/mockups/storyboard-desktop.png. Main area story scenes in ordered list or accordion; selected scene shots in cards with preview, action/camera, duration, state/continuity warnings. Right inspector for references, prompt, model, duration, quote; bottom generate status when relevant. A scene can be created entirely manually. Motion page selects approved frame/shot, model and duration; explicit append new generation vs replace approval. Keyboard accessible reorder.

## Billing and generation dialogs
- Admin and Studio use shared native dialog styles for account, publishing, billing, generation, and destructive actions. The sequencer export uses a wider variant. Escape and the cancel button dismiss a regular dialog while it is idle. A failed confirmation leaves the dialog open with an inline message.
- Pricing rendered from canonical plan config; price/limits from server not hard-coded inconsistent UI.
- Before generation: chosen model, estimated exact credits, available balance, remaining credits, source reference, options and safety notes; confirm only if permitted.
- If no credits: keep editing possible; paid top-up CTA where allowed; show reason for quota restriction.
- The usage dashboard shows the effective plan, balance, pending reservations, storage, and the active subscription period when there is one. The ledger shows account-scoped transaction history with localized labels.
- Payment handling: redirect/embedded provider checkout, waiting for verified server event; cancel/retry UI; do not unlock on client redirect alone.
- Downgrade over quota: show retained data, download/export/delete allowed, blocked create action and reason.
- Accessibility: semantic forms, keyboard navigation/focus trap dialogs, ARIA live for generation status, reduced motion, alt text for art; localized error strings. Critical touch actions ≥44px; do not rely on color or icons alone.
