# Functional Requirements

## Actors and ownership
Visitor (marketing pages), verified user, project owner, project editor, project reviewer, administrator (limited privileged admin functions). A universe has one permanent owner; that owner can invite verified accounts by email as Editor or Reviewer using a seven-day, single-use link. Editors can change creative project content. Reviewers have read-only project access. Upload, AI generation, rendering, billing, project lifecycle, and invitation management remain owner-only. All domain objects belong to a universe and/or account; authorization flows through parent ownership or explicit project membership, never client-supplied owner IDs. See pricing for entitlements.

## Core journey
Visitor views landing/pricing → register/verify or Google login → onboarding (goal: story/short video/characters, language preference) → create first universe (blank or sample template) → create a character and approve references → add location/props/world style → write story, break into scenes/shots → select approved references and scene state → continuity check → generate or external export → import/approve outputs → compile clips/dialogue when available → download/export. User can stop/revisit every step. Empty states offer an actionable next step, not a forced wizard.

## Universe Studio
- CRUD universe with name, summary, cover, genre, languages, visual style, canonical notes. Project creation lets users pick a **Template**: built-in blank or sample starter (*The Verdant Archive*), published official global templates curated by Admin, or the user's own saved personal templates.
- Reusable project templates: owners can save any project as a self-contained personal template (capturing characters, personas, relationships, locations, world records, stories, scenes, shots, dialogue, timelines, and optional private media copied into isolated template storage) and manage them under `/studio/templates`. Admins manage official global templates (draft/publish/edit/delete from project snapshots or custom starter structures) under `/admin/templates` with audit logging. Instantiating a template remaps all IDs atomically and enforces the recipient account's plan and storage quotas.
- Universe overview: characters, locations, assets, stories, recent activity, actionable continuation and quota. Show storage usage and generation status.
- Archive/restore (archive does not bypass plan limits while retained); explicit permanent deletion with confirmation (no recycle bin) that immediately removes the project, cleans up private media files, and releases project and storage quotas while preserving append-only credit ledger and render audit history. Provide export and safe deletion.
- Visual style: medium, palette, lens/camera hints, mood, lighting, aspect ratio, default negative constraints; editable independently of project language.
- Lore/world rules, chronology, tags, recurring themes. Rich plaintext/structured fields; no automatic internet scraping.

## Character Studio & Relationships Graph
- Character identity (stable): name, adult/age as applicable, description, body/face/hair traits, distinguishing features, identity constraints, backstory, goals, personality.
- Detailed Character Persona (independently editable anytime by owner/editor without being blocked by approved visual versions): archetype, persona summary, motto/catchphrase, core values/strengths/flaws/quirks tags, 5-axis personality spectrum (`0–100`), motivations, goals, fears, internal conflict, greatest secret, speech style and voice tone, detailed backstory, and per-episode character arcs.
- Interactive Relationships Graph (`/studio/universes/[id]/relationships`): drag-and-drop character nodes with persisted coordinates, drag-to-connect lines between characters, auto-layout, pan/zoom, filtering by search/category/episode, and detailed bond records (short label, optional reverse label, category, direction, status, strength 1–5, rich description up to 6,000 chars, and linked episode moments).
- Appearance versions (mutable): outfit, accessories, hairstyle variants, props, emotional state; approved identity changes create a new immutable approved version.
- Reference kit: front, back, profile, 3/4, expression, pose (configurable slots); user can import references, generate a set, approve individual images, switch active versions. Store reference provenance and metadata; no implied perfect consistency.
- Manual creation/export always works without AI credits. Draft image optional; reference-based images use approved assets. Never overwrite approved references on regeneration; show before/after/select.
- Link character to voice profile (licensed provider ID + versioned settings). No cloning feature at launch.

## World Studio & Places Map
- **Places Studio (`/studio/universes/[id]/places`)**: dedicated workspace for iconic locations (houses, castles, cities, forests, rooms, ruins) built on `locations`. Supports rich always-editable place details (type, detailed description up to 6,000 chars, atmosphere, architecture, history, secrets, tags, linked characters and episodes), List & interactive **Map** views with drag-and-drop node coordinates (`map_x`, `map_y`), and drag-to-connect **Place Connections** (`location_connections`: short label, reverse label, 8 non-purple categories, travel time/distance, direction, access status, rich route description, and episode moments).
- **Rich World Codex Profiles (`/studio/universes/[id]/world`)**: every world record kind (`style`, `region`, `organization`, `culture`, `history`, `rule`, `power`, `prop`, `lore`) supports an always-editable structured detail profile (`world_records.profile`) with kind-specific sections, in-depth overview, tags, hidden secrets, continuity notes, and multi-entity links to characters, places, episodes, and other world records.
- Locations: name, description, interiors/exteriors, setting, landmarks, time/weather/light presets, reference images, versions.
- Props: reusable item with description, reference and version; ownership/state in scene separate from master item.
- Lore: rules of world, continuity constraints, optional chronology. Reference relationship to characters/locations/props.
- CRUD, version/approval, browse, attach to shots. Avoid deleting versions still referenced; soft delete or explain dependency.
- **Per-Episode Sequencer Switching**: the Sequencer Editor toolbar includes an interactive Episode Switcher listing every episode in the universe with its timeline clip count and duration, automatically flushing pending edits before switching episodes, and offering quick new-episode creation within active plan limits.

## Asset Studio
- Unified image/video/audio references, uploads and generated assets; grid/list/filter/search by type, universe, source, tag, approval and date.
- Preview metadata, original source, dependencies, versions, generation cost/parameters (safe fields), download, replace version, select for scene, archive/delete.
- Files are private, storage quota enforced (10). A logical asset may have several versions; versions reference immutable stored files.
- External AI import: upload generated image/video/audio from another tool, optionally paste prompt/provider metadata. Do not automatically fetch arbitrary remote URLs in MVP.
- Export prompts and selected refs to ZIP with manifest. Original downloads always available to owner (even after downgrade). No added watermark.

## Story & Storyboard Studio
- Story title, synopsis, narrative, style, language. Manual editor, auto-save explicit status; conflict and unsaved-change handling. No LLM script writing in initial MVP.
- Ordered scenes (location, time, cast, objective, description, state before/after), ordered shots per scene (shot type, camera angle/motion, desired duration, action, prompt notes, approved assets).
- Drag reorder with keyboard alternative and transactional ordering. Shot-level regeneration; status/progress/draft without disrupting other shots or approved assets.
- Dialogue lines store speaker, text, spoken language, voice profile code/version, timing, and an optional project audio asset. Lines are editable with optimistic revision checks and included in storyboard JSON. Creators can select generated or imported audio and use script timing to assemble audio clips and captions.
- Storyboard cards show shot thumbnails, duration, current status, warnings; editor detail and reference selector. Can export prompt pack per shot/scene or project. No direct promise of studio film-quality output.

## Continuity Engine
- Store per-scene state snapshots and constraints. Basic plan: selected references, required-field and missing-reference checks, visible conflicts for canonical vs explicitly assigned appearance. Advanced: compare adjacent scenes for outfits, prop possession, location/time/state transitions and missing dependencies; explain each warning and allow user to resolve or acknowledge.
- Acknowledgment is persisted with check ID/version; editing inputs invalidates affected checks. Good-faith override for intentional creative changes, not a claim consistency was verified visually.
- Show risk before paid generation. Hard block only invalid input, authorization/quota/moderation/cost failures; consistency warnings may be acknowledged.
- Keep selected asset version reproducible; changed master identity marks dependent draft shots stale, not destructive rewrite. See 06.

## Integrated Motion & Voice Studio
- Select approved image/shot, model, duration (5 or 10 seconds), motion prompt. Output is a new video asset/version. Premium models only allowed on eligible plans; show exact quotes. Save model, parameters, output, source version.
- Voice: licensed voices, preview (charge if actual provider call; use fixed demo sample for free preview), text, language and available stability/speed settings, versioned voice profile. Cost per block per pricing; regeneration is new charge. No unconsented impersonation or custom cloning.
- Generation jobs are asynchronous, persistent, restart-safe. Show queued, processing, downloading/saving, completed, failed/cancelled; real progress if provider provides it, otherwise indeterminate. Keep output after refresh. Retry operation safely; explicit paid regenerate vs system retry.

## Scene Sequencer & Export
- Each film or episode has a saved timeline with four visual tracks (`V1–V4`), four audio tracks (`A1–A4`), a caption track (`C1`), and two title tracks (`T1–T2`). Assemble approved storyboard shots and dialogue into a starting edit, or place project media directly. Support multi-select, marquee selection, copy/cut/paste, right-click menus, main-track magnetic packing (`V1`), trim left/right to playhead, direct preview canvas transforms, clip speed (`0.25×–4×`), non-destructive audio extraction to `A1–A4`, canvas backgrounds (black, solid color, blur), styled text presets, RGBA color adjustments/filter presets, in/out animations, property keyframes, and non-destructive cut-boundary transitions. The browser previews the composition with parity to FFmpeg MP4 export across a whole timeline, scene, or time range within plan limits. Eligible owners and editors can edit and save checkpoints; legacy 9-track compositions upgrade automatically. Reviewers can preview.
- Export original files, portable pack (JSON schemaVersion + prompts/refs + assets selected), regular downloads allowed all plans. Create large export in background, retain/expire temp files deliberately.
- Rendering limits apply per successful final MP4 within monthly period (reserve while pending); retries of same failed system job must not deduct twice. No final MP4 render on Explorer. Original uploaded/generated videos downloadable.
- Video composition aspect ratio choices 16:9, 9:16, 1:1, resolution cap plan; actual source quality remains source quality.

## Account and admin
Account: profile, locale, account deletion/export, settings, plan/usage, credit history, checkout, invoices/portal link. Show exact quota period start/end, plan, balance, pending reserved. Upgrade/downgrade handled per 05/11.
Admin: localized `/en/admin` and `/id/admin` routes are role-gated. Admins are redirected there from Studio pages and denied regular Studio APIs. The console provides user lookup, complete versioned plan limits and pricing, per-version Dodo product validation, versioned generation model settings, spending/budget and job/provider failure views, disk usage, billing webhook/reconciliation status, backup and restore results, and portfolio moderation. Manual credit compensation requires a reason and explicit confirmation. Sensitive changes record the acting admin; no raw secrets or arbitrary user file access are available through the console.

## Optional public creator portfolio
- A creator explicitly opts in to a public profile and publishes a separate text-only preview for each chosen project. Private media, prompts, storyboards, filenames, and original project fields are not included by default.
- Comments are held for moderation before publication. Authenticated visitors can submit one report per profile; admins can approve/reject comments and review/dismiss reports.
- Hiding the profile or a preview removes it from public reads immediately. Public creator pages are separate from the private studio routes.

## Project collaboration
- The owner creates per-project invitation links for a normalized email and selects Editor or Reviewer. The token is shown once, stored only as a hash, expires after seven days, and can be revoked before acceptance.
- Acceptance requires a verified Kisalora account whose email matches the invitation. A project has one owner; membership cannot transfer ownership. The owner can see and revoke joined members and pending invitations.
- Editors can read and edit storyboards, character/location versions, world records, dialogue, and asset metadata/approval. Reviewers can read project and private media content but cannot mutate it. Upload, paid generation, final rendering, billing, project archive/delete, and collaborator administration stay owner-only.
- Removing membership immediately blocks subsequent authorized reads and writes. Invite links are bearer credentials and should only be sent to the intended email account.
