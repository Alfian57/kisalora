# Implementation Roadmap for Codex

Use small, verifiable milestones; plan needs to stay coherent with 03–13. This is build order, not promise of all features on initial public deployment. A feature advertised on public pricing must actually work or be omitted/clearly future. All external services remain mock or disabled until approval. No one-shot unverified "build all".

## Current implementation checkpoint
The repo has a bilingual Next.js studio, PostgreSQL-backed media jobs/credit reservations, deterministic mock image/video/audio, Fal image/video/TTS adapters, Dodo hosted checkout/webhooks, private MP4 export, and coordinated Restic backup/isolated restore scripts. On 2026-12-18, the local PostgreSQL integration suite and authenticated Chrome journey passed, and a local Restic drill restored a disposable database plus two app-uploaded files with their SHA-256 hashes verified. Since that checkpoint, opt-in text-only creator portfolios with comment/report moderation, revisioned shot dialogue, the private S3-compatible copy/verify utility, and project invitations with Editor/Reviewer access have been implemented; a disposable Moto endpoint verified two uploaded objects and ranged reads. Current lint, typecheck, and production build passed after the collaboration changes; integration and browser reruns are pending because the local Docker daemon and disposable PostgreSQL instance were unavailable. Local storage remains the app runtime path until a full media-pipeline cutover is implemented. This is implementation progress, not production acceptance: provider requests and Dodo Test Mode remain unverified without account credentials/product IDs; staging deployment was not available; Docker, domain/TLS/VPS, offsite backup, merchant approval, and live acceptance remain open. Marketplace, configurable passes, voice-profile management and dialogue audio generation, additional AI features, and the richer creator workflow are still planned work.

## Follow-up from the Studio workspace audit

Jobs shows existing generation and render histories. Portable ZIP is streamed from the asset library today. A persistent asynchronous ZIP queue still needs a design for quotas, output expiry, and private downloads. Account-level data export and deletion still need a data-handling and retention decision. Standalone onboarding and richer voice-profile management remain planned capabilities. Provider acceptance and production rollout continue through their existing gates.

## Milestone 0: Project Bootstrap
- Initialize full-stack Next.js App Router, strict TS/no src, Bun with `bun.lock`, Tailwind v4/shadcn, lint, format, test, CI skeleton, .env.example, next-intl, route groups and module structure.
- Docker Compose dev PG, web/worker design, Drizzle migration/scripts; validate config; basic /healthz.
- Import approved logo and hero/demo assets that belong in public; retain mockups in assets as references only. Implement theme CSS variables/fonts, reusable Button/Input/Card/Dialog/Empty/Error/Badge patterns. Do not change logo.
- Inspect all relevant image refs, verify landing UI against 02/04, no screenshot-based UI or decorative fake controls.
- Done: clean install, dev start, lint/typecheck/test/build, en/id routes, local files excluded from git, README run commands.

## Phase 1: Core Foundation (free manual workspace)
1. Landing/pricing/auth (real registration + local session, Google only configured; dev-safe email adapter), verified welcome grant schema, initial plan config and role guards. Marketing page responsive, actual working nav and CTA, pricing caps from plan seed.
2. Dashboard/first-universe wizard/blank & demo template, account settings/locale, universe ownership and quota. Dev seeder all implemented entities and sample files.
3. Character/World Studio with identity vs appearance/version, locations, props/lore/styles. Reference upload (no live generation), approvals and version history. Asset library CRUD and download. Implement local storage adapter, DB metadata/quota/reservations, Nginx private file contract; cross-user tests.
4. Manual stories/scenes/shots skeleton and reference selection, basic structural continuity and basic export prompt/JSON. Usable end-to-end without AI. (Story editing can be refined in Phase 3.)
5. Admin safe overview/config, no payment live; mock usage/job states only. Backup scripts/health/restore drill in dev or staging, document operations.
Phase exit: user can create first project, character, location, shot, import asset, approve and export; both languages, storage/ownership tests, no fake generation buttons. Backups/Persistent mount proven before paid launch.

## Phase 2: AI Integration & Monetization
- Implement adapters/approved catalog, deterministic mock generation, server quotes, credit ledger/grants, reservation and transactional outbox, async pg-boss worker, provider request recovery, private download and UI jobs/status. Initial image/video/voice paths are implemented; provider acceptance, spend caps and sandbox/live validation remain open.
- Character six-view kit parent + partial output handling; approval/regenerate/version dependencies, external workflow export/import. Add provider live tests only with explicit spend approval, verify endpoint prices/licensing/retention.
- Subscription/credit top-up checkout adapter/mock flows, idempotent payment events, entitlements and grants/expiry, plan changes/refunds/reconciliation, usage/admin budget. Apply one-time welcome after verification.
- Approval gate: real payment merchant/compliance, current provider docs/rates, verified sandbox/webhooks, no customer money until advertised MVP features match actual service.
Phase exit: mock purchase → reserve → generate example output → local persist → settle → approved asset; failures/duplicates tested; no double debit. Offsite backup/restore including ledger validated.

## Phase 3: Creative Production
- Finish storyboard workflow: scene/shot ordering, dialogue and continuity snapshots (basic/advanced), stale refs and warning acknowledgments, individual-shot regeneration.
- Initial queued image-to-video and bilingual TTS adapters, private output files, and an MP4 export worker are implemented. Verify provider approvals, costs, actual output quality, voice terms, and live settings; richer voice profiles/versioning remain.
- The Studio includes a per-episode sequencer with layered compositions, dialogue and subtitles, browser preview, checkpoint restore, and MP4 export of a selected time range. Project owners can download project JSON or a portable ZIP with selected media.
- Full billing feature gating and plan comparison in 05, accessible UI, tests, capacity/load, user acquisition/beta.
Phase exit: original story demo from character to 25s assembled sequence, no unsupported promises, backup/restore rehearsal, provider sandbox verification, and controlled internal live smoke checks. Open paid access to the public once production acceptance, provider approval, and security gates pass.

## Phase 4: Later, not promised for MVP
- AI-assisted story writing (LLM, cost model/approval separate), visual consistency analysis, richer continuity, lip sync, additional provider models, more editing.
- Marketplace (original templates/character assets, moderation/payout/tax/merchant review), expanded portfolio sharing. One-project pass/yearly/local pricing validated by user demand.
- Object storage migration/multi-worker infrastructure if metrics support. No premature architecture change.

## Codex working instructions per task
Read AGENTS + relevant docs and assets → plan small vertical slice → implement tests with mock → run validation → report exact behavior vs expected, failures, decisions, next. Do not build all phases in one prompt. If you discover conflict (price table vs mockup, storage quota vs real disk, provider unsupported), update proposal or ask owner; never silently replace baseline.
