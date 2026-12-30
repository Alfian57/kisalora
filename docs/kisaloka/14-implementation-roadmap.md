# Implementation Roadmap for Codex

Use small, verifiable milestones; plan needs to stay coherent with 03–13. This is build order, not promise of all features on initial public deployment. A feature advertised on public pricing must actually work or be omitted/clearly future. All external services remain mock or disabled until approval. No one-shot unverified "build all".

## Current implementation checkpoint
The repo implements the complete bilingual Next.js studio across Phases 1–3 and the owner-approved Phase 4 capabilities on top of PostgreSQL + Drizzle (zero schema drift at migration `0025`) and **strictly mutually exclusive dual storage (`STORAGE_BACKEND=local` vs `STORAGE_BACKEND=s3`)**. Implemented capabilities include:
- **Core Studio & AI Pipeline**: Character/World/Places/Relationships/Asset/Story/Storyboard Studios, 33-model multi-provider AI catalog across **Google Vertex AI** (Imagen / Veo / Gemini), **Alibaba Cloud Model Studio** (Wan / Qwen), and **ElevenLabs** (TTS, Dialogue, SFX, Music, Voice Design, Scribe, Stem Separation, plus restricted synthetic-media Voice Changer / Dubbing / Lip Sync locked in production pending Dodo Payments approval), fail-closed Dodo Moderation API screening, SSRF DNS/IP protection (`lib/net/ssrf.ts`), ElevenLabs HMAC-SHA256 webhook receiver (`ELEVENLABS_WEBHOOK_ENABLED`), Admin `RECONCILIATION` job release/recover controls, `asset_dependencies` provenance tracking, and Sequencer MP4 rendering with server-enforced Explorer watermarks.
- **Account, Voice, Portability & Onboarding**: Standalone `/[locale]/onboarding` outside `(studio)` with custom Forest/Gold/Ivory WebP artwork, versioned `voice_profiles` with 0-credit WAV previews and direct per-dialogue TTS auto-linking, persistent asynchronous `export_jobs` ZIP queue, full Portable Project Pack ZIP import with zip-slip/zip-bomb guards + Sharp/`ffprobe` validation + full timeline/asset/shot ID remapping, and self-service Account Data Export & Account Deletion.
- **Billing & Phase 4**: Full Dodo Payments lifecycle (hosted checkout, Customer Portal, webhooks, annual drip clawback, worker + admin reconciliation, 10 canonical Test/Live catalog products + `KISALORA10`), **Creator Template Library** (moderated original personal templates, free idempotent unlocks with no credit transfers, transactional `FOR UPDATE` delete protection for unlocked templates), **Regional Display Currency** selector (`USD/IDR/EUR/GBP/SGD/MYR`), **Visual AI Consistency Analysis**, restricted **AI Lip Sync** (locked in production pending Dodo approval), and **Organization / Team Workspaces**.
- **Ops & CI**: Default `worker` in `compose.deploy.yaml`, complete `Dockerfile` `database` stage, zero-dependency redacted JSON logger (`lib/logger.ts`), automated 60-minute storage housekeeping, Admin disk/backup/storage health alerts, Nginx `/_private_exports/` & `/api/v1/universes/import-portable` (`95m`) routes, and GHCR + `bun pm audit` + Trivy release workflow.

Three policy-excluded Phase 4 items intentionally remain unbuilt: **Custom Voice Cloning** (anti-impersonation policy), **GPU Model Training** (outside single-VPS scope), and **Social Media Auto-Posting OAuth** (third-party app review). This is verified code implementation, not live production launch acceptance: live Dodo merchant/product approval, DNS/TLS/VPS deployment, offsite SFTP Restic backups, and live provider spend sign-off remain separate operator launch gates.

## Follow-up from the Studio workspace audit
All prior studio workspace audit follow-ups (persistent async ZIP queue `export_jobs`, account-level export & deletion, standalone `/[locale]/onboarding`, versioned voice-profile management & direct dialogue TTS, and portable project ZIP import) are now implemented and verified across 4 iterative crosscheck audit rounds (`ZERO FINDINGS` on clean-room Round 4). Provider acceptance and production rollout continue through their existing launch gates.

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
- Creator Template Library (free original templates, moderation), expanded portfolio sharing. Yearly/local pricing validated by user demand.
- Object storage migration/multi-worker infrastructure if metrics support. No premature architecture change.

## Codex working instructions per task
Read AGENTS + relevant docs and assets → plan small vertical slice → implement tests with mock → run validation → report exact behavior vs expected, failures, decisions, next. Do not build all phases in one prompt. If you discover conflict (price table vs mockup, storage quota vs real disk, provider unsupported), update proposal or ask owner; never silently replace baseline.
