# Functional Requirements

## Actors and ownership
Visitor (marketing pages), verified user, project owner, project editor, project reviewer, administrator (limited privileged admin functions). A universe has one permanent owner; that owner can invite verified accounts by email as Editor or Reviewer using a seven-day, single-use link. Editors can change creative project content. Reviewers have read-only project access. Upload, AI generation, rendering, billing, project lifecycle, and invitation management remain owner-only. All domain objects belong to a universe and/or account; authorization flows through parent ownership or explicit project membership, never client-supplied owner IDs. See pricing for entitlements.

## Core journey
Visitor views landing/pricing → register/verify or Google login → onboarding (goal: story/short video/characters, language preference) → create first universe (blank or sample template) → create a character and approve references → add location/props/world style → write story, break into scenes/shots → select approved references and scene state → continuity check → generate or external export → import/approve outputs → compile clips/dialogue when available → download/export. User can stop/revisit every step. Empty states offer an actionable next step, not a forced wizard.

## Universe Studio
- CRUD universe with name, summary, cover, genre, languages, visual style, canonical notes. Wizard optional with starter kit (sample project or blank).
- Universe overview: characters, locations, assets, stories, recent activity, actionable continuation and quota. Show storage usage and generation status.
- Archive/restore (archive does not bypass plan limits while retained); explicit deletion, confirm and recycle bin. Provide export and safe deletion.
- Visual style: medium, palette, lens/camera hints, mood, lighting, aspect ratio, default negative constraints; editable independently of project language.
- Lore/world rules, chronology, tags, recurring themes. Rich plaintext/structured fields; no automatic internet scraping.

## Character Studio
- Character identity (stable): name, adult/age as applicable, description, body/face/hair traits, distinguishing features, identity constraints, backstory, goals, personality. Relationship edges within universe.
- Appearance versions (mutable): outfit, accessories, hairstyle variants, props, emotional state; approved identity changes create a new immutable approved version.
- Reference kit: front, back, profile, 3/4, expression, pose (configurable slots); user can import references, generate a set, approve individual images, switch active versions. Store reference provenance and metadata; no implied perfect consistency.
- Manual creation/export always works without AI credits. Draft image optional; reference-based images use approved assets. Never overwrite approved references on regeneration; show before/after/select.
- Link character to voice profile (licensed provider ID + versioned settings). No cloning feature at launch.

## World Studio
- Locations: name, description, interiors/exteriors, setting, landmarks, time/weather/light presets, reference images, versions.
- Props: reusable item with description, reference and version; ownership/state in scene separate from master item.
- Lore: rules of world, continuity constraints, optional chronology. Reference relationship to characters/locations/props.
- CRUD, version/approval, browse, attach to shots. Avoid deleting versions still referenced; soft delete or explain dependency.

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
- Each film or episode has a saved timeline with four visual tracks, four audio tracks, and a caption track. Assemble approved storyboard shots and dialogue into a starting edit, or place project media directly. Trim, split, duplicate, reorder, crop and transform clips, edit fades and mix dialogue with source audio. The browser previews the composition and the owner can export a whole timeline, scene or time range within plan limits. Eligible owners and editors can edit and save checkpoints. Reviewers can preview.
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
