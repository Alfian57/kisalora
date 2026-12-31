# Source & Decision Log

## Explicitly accepted or directed by owner
- B2C international SaaS targeting people who have not started a business yet and want to begin creating with AI; creative-character studio expanded into a creative universe production workspace.
- Hybrid model (manual/external workflow and integrated paid AI generation). AI video and AI voice such as ElevenLabs. Name Kisalora, approved original logo from brainstorming.
- Indonesian and English website; no purple; subtle modern fantasy landing. Brand and palette are primary creative direction.
- Full-stack Next.js, own-server file storage first (no AWS S3 or similar object storage).
- Keep Bun as the repository package manager and use the committed `bun.lock`.
- Open the paid MVP to the public after production acceptance and controlled internal live smoke checks.
- Deliver separate Markdown files, attached images and an explicit backup context for Codex.

## Refined implementation proposals (owner can revise)
- Four monthly plans Explorer/Starter/Creator/Studio at $0/$9/$19/$39 with precise entitlements and credits; credit catalog, top-up packs and contribution estimates (05), no annual/regional plans yet. Pricing not validated with customers. Clarified archive counts, top-up bucket preservation on downgrade, decimal bytes, partial kit cost, and period handling to avoid implementation ambiguity. Plan entitlements canonical in 05 even if mockup values differ.
- PostgreSQL + Drizzle, Better Auth, pg-boss instead of Redis, local private persistent bind mount, Nginx authorized streaming, Node.js worker, FFmpeg, CI/CD GitHub Actions/GHCR; proposed versions validated at implementation.
- fal.ai as unified first AI adapter; ElevenLabs TTS through fal, candidate models per 05/06. Mock default. No custom voice cloning. Merchant of Record candidate Dodo Payments pending product, credits, KYC/payout approval. Do not build live on unsupported assumptions.
- VPS 4vCPU / 8GB / 160GB initially; no benchmark proof. Disk quota must account all users and physical capacity. Backup restic/SFTP separate host + coordinated pg_dump; RPO 24h, RTO 4h targets, 7 daily/4 weekly/6 monthly retention and restore rehearsal are proposals not SLA.
- English agent-facing docs to optimize portability across coding agents; bilingual live product copy and locale specs included. Layout mockups and fictional sample media are new visual interpretations, not approved pixel-perfect production screen. Mockups are generated and may have illustrative numbers, not executable UI. Approved logo is preserved; clean vector/transparent version still needed.
- Basic/advanced continuity rules detect structured state contradictions, not verified visual-perfect identity. Roadmap defers LLM story assistant, lip sync, community template library, voice cloning and object storage scaling. Product name/domain/trademark clearance not performed.
- 2026-12-18 owner decision: include per-project collaboration using one permanent owner and email-bound, seven-day Editor/Reviewer invitations. Editor can change creative content; Reviewer is read-only. Upload, AI, rendering, billing and project lifecycle remain owner-only. Community template library and configurable passes remain planned; public portfolio, project collaboration, and provider/billing live approval are separate readiness items.
- 2026-12-26 owner decisions (Complete Features + Dual Storage):
  - **1B (Migration Reset)**: Dev/production DB may be reset; all new DDL tables/columns were folded into `db/migrations/0022_generation_quotes_llm_provider_modes.sql` with synchronized `0022_snapshot.json` (zero Drizzle drift), dev DB reset/re-seeded, and all 6 Dodo Test Mode product mappings + `KISALORA10` restored.
  - **2B (Strictly Mutually Exclusive Dual Storage + Safe Phase 4)**: Full runtime support for BOTH `STORAGE_BACKEND=local` (never touches S3) and `STORAGE_BACKEND=s3` (zero permanent files under `STORAGE_ROOT/{users,templates,exports}`, ephemeral scratch cleaned in `finally`, no cross-backend fallback), plus 6 implemented Phase 4 features: Creator Template Library, One-Project Pass (`$14`/30d), Regional Display Currencies (`USD/IDR/EUR/GBP/SGD/MYR`), Visual AI Consistency Analysis, AI Lip Sync (`fal-ai/latentsync`), and Organization / Team Workspaces. Explicitly excluded by policy/scope: Custom Voice Cloning, GPU Model Training, Social Auto-Posting OAuth.
  - **3A (Welcome Credits vs Explorer Video Trial)**: Explorer's `1×/month` `video-seedance-lite-5s` (`25 cr`) trial may spend welcome credits; all other video models and AI Auto Caption strictly exclude welcome credits.
  - **4A (Live-Verified Fal Models)**: Verified live on `fal.ai` and registered in `model-registry.ts`: `video-veo-fast-8s` (`fal-ai/veo3.1/fast/image-to-video`, `4s|6s|8s`, `200/300 cr`) and `video-lipsync` (`fal-ai/latentsync`, `50 cr`).

- 2026-12-28 owner decisions (Multi-Provider AI Restructuring & OpenRouter Removal):
  - **Three Active Launch Providers**: Restrict active AI integrations strictly to **ElevenLabs Creator** (audio + optional per-second Lip Sync; ElevenLabs Flows image/video removed), **Google Vertex AI** (Nano Banana 2.1/3, Veo 3.1 Lite/Fast/Standard, Gemini Omni 1.2 Flash, Gemini 3.5/3.8/4 LLM/Vision), and **Alibaba Cloud Model Studio International / Singapore** (Z-Image Turbo, Wan 2.7 Image/Pro, Qwen-Image 3.0, HappyWan, Wan 2.7 I2V/T2V, Qwen 3.8/3.7/4 LLM). **OpenRouter and fal.ai are completely removed.**
  - **1 (DB Migration Reset)**: Reset allowed — replaced migration `0023` cleanly with `0023_multi_provider_ai_platform.sql` (`provider_api_keys`, `ai_provider_configs`, `ai_provider_spend_ledger`, job provenance/price snapshots, 33-model catalog seed).
  - **3 (Pricing, Credits & ElevenLabs)**: Kept all 4 plan prices (`$0/30 cr`, `$12.99/450 cr`, `$29.99/1400 cr`, `$79.99/4200 cr`), top-ups, and `$0.0042/cr` cost ceiling unchanged. Explorer 1×/mo video trial uses `video-preview-4s` (`veo-3.1-lite-generate-001`, `29 cr <= 30 welcome cr`). ElevenLabs Dubbing uses `dubbing_v1` (`85 cr/min`); `video-lipsync` (`14 cr/s`, min 5s = `70 cr`), `audio-video-to-music`, and `audio-stem-separation` enabled by default and independently toggleable in Admin.
  - **4 (Localized Mask Inpainting)**: Migrated from GPT Image 2 to Vertex AI `image-nano-banana-3` (`14 cr`) default with Alibaba `image-wan-pro` (`19 cr`) alternative.

- 2026-12-29 owner decision (Remove One-Project Pass):
  - Removed the One-Project Pass feature completely across UI, API, billing/entitlement/credit services, env examples, tests, docs, and database schema/migrations (DB reset approved: removed `project_passes` table and `checkout_intents.target_universe_id` from `0022_generation_quotes_llm_provider_modes.sql` and synchronized snapshots `0022`/`0023`). Monetization remains strictly plan subscriptions and credit top-up packs.
- 2026-12-29 owner decisions (Redis 7.4 Ephemeral Cache Architecture):
  - **1A (Authorize Redis Cache Alongside pg-boss)**: Authorized `redis:7.4-alpine` + `ioredis` strictly as an ephemeral, fail-open cache, atomic Lua rate limiter, and cross-process invalidation/coordination layer (updating `AGENTS.md`, `07-technical-architecture.md`, and `12-deployment-backup-restore.md`). PostgreSQL + `pg-boss` remains the sole durable database and transactional job queue.
  - **2A (Better Auth `secondaryStorage` + DB Session Durability)**: Enabled Better Auth `secondaryStorage` backed by Redis (`get`, `set`, `delete`, atomic Lua `getAndDelete`, atomic Lua `increment`) WITH `session: { storeSessionInDatabase: true }` and `rateLimit.storage: "secondary-storage"`, preserving database session foreign keys/revocation and Redis-outage fallback.
  - **3A (Hardened Internal Compose Redis + External `rediss://` Support)**: Bundled internal-only `redis:7.4-alpine` (`--requirepass`, `--maxmemory`, `--maxmemory-policy allkeys-lru`, `--save "" --appendonly no`, dangerous commands renamed/disabled) in `compose.deploy.yaml` (plus loopback dev port `6379` and test port `16379`), while `REDIS_URL` also accepts external managed `rediss://`.
  - **4A (Fail-Open `/readyz` by Default)**: Defaulted `REDIS_REQUIRED=false` so transient Redis failures mark `/readyz` `200 { status: "ready", cache: "degraded" }` and fall back safely to PostgreSQL/L1 memory via circuit breaker; operators can opt into strict `503` readiness gating with `REDIS_REQUIRED=true`.
  - **Strict Exclusions**: Credit balances/reservations/ledger, checkout/webhooks, decrypted provider API keys, private media streams, admin audit logs, and un-scoped user PII are never cached in Redis. Vertex OAuth2 tokens stored in Redis are encrypted with AES-256-GCM + HKDF-SHA256 + AAD (`lib/crypto/secrets.ts`).
  - **5A & 5B (Vertex Credentials & Dynamic Admin Config)**: Support BOTH server-side ADC/WIF (`GOOGLE_APPLICATION_CREDENTIALS`) AND AES-256-GCM encrypted GCP Service Account / WIF JSON uploaded to `provider_api_keys` (processed 100% in memory via `google-auth-library`). Provider region/endpoint/storage/budget configurations are dynamic in Admin > AI Providers (`ai_provider_configs`) using strict anti-SSRF allowlists (no arbitrary raw URLs) and 15-minute admin step-up password re-authentication (`POST /api/v1/admin/reauth`).
  - **6 (Encryption Key)**: Dedicated `SECRETS_ENCRYPTION_KEY` (≥ 32 chars or `SECRETS_ENCRYPTION_KEY_FILE`) required with zero fallback to `BETTER_AUTH_SECRET`; `modules/mcp/tokens.ts` unified onto `lib/crypto/secrets.ts`. Master key rotation/multi-version keyring remains explicitly out of scope.
  - **7 (Free LLM/Vision Endpoints)**: Enforced server-side per-provider spend reservation (`ai_provider_spend_ledger`) + DB rate limits on `expand-prompt`, `sketch-to-shots` (Starter+ + 10/hr + consent), and `support/chat` (graceful fallback to RAG-only on budget cap).
  - **8 (Dependency)**: Added `google-auth-library` (`11.4.1`) for Vertex AI OAuth2/ADC/WIF token minting; all HTTP calls use native `fetch`.
- 2026-12-29 owner decision (Loading Screen vs Skeleton Boundary):
  - Full-screen loading screens (landing opening-scene cover, root locale transitions, Studio/Project/Admin shell entry boundaries, and standalone routes such as auth, onboarding, invitations, and creator portfolios) must keep `PageLoading` (`app/loading-state.tsx`) with the Kisalora emblem and progress bar. Skeletons (`app/content-skeleton.tsx`, `app/studio-skeletons.tsx`) are strictly limited to dynamic components and in-shell content regions inside an already-mounted page or shell. Authoritative rules live in [04-ux-ui-spec.md](04-ux-ui-spec.md#loading-states).
- 2026-12-29 owner decisions (Legacy Feature Removal, 35mm Seeder Assets & Local Staging Media Streaming):
  - **DB Reset Approved**: Tightened `character_reference_slots` directly in `db/schema.ts` and `db/migrations/0023_multi_provider_ai_platform.sql` to strictly `('masterSheet', 'accessoriesSheet')`, removing all 10 legacy single-angle turnaround slots (`front`, `back`, `sideLeft`, `sideRight`, `threeQuarter`, `faceDetail`, `bodyDetail`, `outfitDetail`, `expression`, `pose`), the `"referensi lama"` UI block, and the 30 legacy seeded image files under `public/demo/verdant/references/`.
  - **UI/API/Config Legacy Cleanup**: Removed dead `isSeededVerdantProject`, Portable ZIP v1 legacy import support (v2 only), MCP `"Legacy token"` UI tooltip, deprecated `AI_PROVIDER_MODE=elevenlabs` env alias, and 9-track timeline normalization (canonical 11 tracks only), while preserving security/billing/encryption backwards compatibility (`v1` cipher decryption, `credit_grants.mode = 'legacy'`, retired AI model cleanup).
  - **Local `start:all` Private Media Streaming Fix**: Added `shouldUseLocalAccelRedirect()` in `lib/config.ts` and `LOCAL_MEDIA_ACCEL_REDIRECT=false` in `scripts/dev-runner.ts` so local staging previews (`next start` without Nginx) stream private media/avatars/exports directly while production behind Nginx continues using `X-Accel-Redirect`.

## Open launch validation checklist
1. Interview target creators/test onboarding/pricing. Benchmark generation yield and actual costs, time to first scene, retention. No revenue guarantee.
2. Register/check name, domain and trademark with appropriate review; confirm image/voice/model commercial-use terms. Clear brand derivative before production.
3. Verify each official AI endpoint, input constraints, billing unit/mathematical rounding, actual latency/resolution/output file access and retention; disable unsupported models. Confirm credits for provider's failure modes.
4. Dodo Payments merchant approval for AI image/video/voice and consumption credits; verify payout to owner's Indonesian account, applicable payment fees, supported plan-change features, policies, tax and business/consumer requirements. No live checkout until approved. Owner must review privacy/terms/AUP with appropriate professional when needed.
5. Choose VPS region/host/domain and backup host; assess average/max storage, bandwidth, offsite backup capacity, restore duration; load tests and cost budget alerts. A 160GB VPS cannot meet every theoretical sold quota.
6. Confirm auth/email/DNS, OAuth redirect, secrets, provider webhook verification, rate limits, moderation and backups. Run mock + authorized limited live tests. Publish only available features.
7. Confirm production logo without artifacts (SVG/transparent PNG) and responsive/accessible implementation from approved master. Do not ship generated UI mockups as product.

## Official reference URLs
Sources consulted during brainstorming (Dec 2026), plus operational reference docs. Pricing/policies/API contracts change; verify at implementation, not only from this list.

| Topic | Official URL |
|---|---|
| fal pricing | https://fal.ai/pricing |
| FLUX Schnell | https://fal.ai/models/fal-ai/flux/schnell |
| Nano Banana edit | https://fal.ai/models/fal-ai/nano-banana/edit |
| Nano Banana 2 edit | https://fal.ai/models/fal-ai/nano-banana-2/edit |
| Kling 2.5 standard | https://fal.ai/models/fal-ai/kling-video/v2.5-turbo/standard/image-to-video |
| Kling 3.0 standard | https://fal.ai/models/fal-ai/kling-video/v3/standard/image-to-video |
| ElevenLabs via fal | https://fal.ai/models/fal-ai/elevenlabs/tts/multilingual-v2 |
| ElevenLabs pricing | https://elevenlabs.io/pricing |
| fal async queue | https://fal.ai/docs/documentation/model-apis/inference/queue |
| fal webhooks | https://fal.ai/docs/documentation/model-apis/inference/webhooks |
| fal retention | https://fal.ai/docs/documentation/model-apis/media-expiration |
| Dodo pricing | https://dodopayments.com/pricing.html |
| Dodo accepted countries | https://docs.dodopayments.com/miscellaneous/accepted-countries-and-territories |
| Dodo merchant policy | https://docs.dodopayments.com/miscellaneous/merchant-acceptance |
| Lemon Squeezy status | https://docs.lemonsqueezy.com/ |
| Paddle acceptable use (only if considering alternative) | https://www.paddle.com/help/start/intro-to-paddle/what-am-i-not-allowed-to-sell-on-paddle |
| Next.js self-hosting | https://nextjs.org/docs/app/guides/self-hosting |
| Better Auth / Next | https://better-auth.com/docs/integrations/next |
| pg-boss | https://github.com/timgit/pg-boss |
| PostgreSQL logical backup | https://www.postgresql.org/docs/current/app-pgdump.html |
| PostgreSQL restore | https://www.postgresql.org/docs/current/app-pgrestore.html |
| restic documentation | https://restic.readthedocs.io/en/stable/ |
| Nginx internal location and alias (implementation reference) | https://nginx.org/en/docs/http/ngx_http_core_module.html |

No payment account, API account, cloud server, project repository or live app was created. This package contains documents and reference images only. Verify compatibility, licenses and exact technical parameters when coding.

## 2026-12-31 Dodo Payments review preparation (owner decision)
- Replace the paid community template marketplace, including its routes and schema, with the free authenticated Creator Template Library. No template credit split, price, or creator payout. Existing marketplace migrations were replaced for clean installs; production database reset is authorized only at the separately reviewed deployment stage.
- Retain Voice Changer, Dubbing, and Lip Sync for restricted synthetic-media workflows; live operation is locked until explicit Dodo approval. Dodo text/image moderation is tested in Test Mode; paid live moderation remains off until approval.
- Prepare ten first-party SaaS products for each Dodo mode, with prices and billing intervals as specified in the canonical pricing document. Production checkout remains off until live credentials, webhook configuration, and owner approval.

## 2026-12-31 ICP A Focus, Studio UX Simplification & Official-Rate Credit Recalibration (owner decision)
- **ICP Focus & Copy (without fabricated media):** Narrow primary English positioning toward solo English-speaking Faceless Serial Storytellers (consistent characters across episodes, image-first contact sheets before video spend, clean asset exports alongside optional built-in editing). Keep authentic *The Verdant Archive* sample artwork/video untouched until live API dogfooding produces real replacement proof clips.
- **Progressive Disclosure & Defaults:** Prioritize core serial production links (`Overview`, `Characters`, `Episodes`, `Media`, `AI Studio`) on the project rail and tuck secondary lore/trailer tools under collapsible `Lore & More` (auto-expanding on active secondary routes); keep Hub sidebar secondary utilities under collapsible `More tools`; promote Image-First Storyboard Sheet (`~7 cr`) + `0 cr` Animatic ahead of video generation; default Sequencer to **Simple (4 tracks)** with 1-click toggle to **Pro (11 tracks)**; upgrade task-scoped `ModelPicker` / `ModelSelectDropdown` to a transparent hybrid pattern (real model names, `Recommended` auto-default, rectangular tier tags, credit cost, and 1-line "best for" guidance).
- **Credit & Official Provider Rate Recalibration (`0026_credit_recalibration_official_pricing.sql`):** Re-verified official 2026-12-31 pricing for Google Vertex AI, Alibaba Cloud Model Studio Singapore (`happywan` `480p $0.0413/s · 720p $0.0825/s · 1080p $0.1650/s` → `10/20/40 cr/s`, base `50 cr`), ElevenLabs Creator (`audio-sfx` → `10 cr / $0.040`), and Dodo Payments (`6.0% + $0.40` international subscription; conservative `7.5% + $0.45` reserve retained). Recalibrated plan credits (keeping exact USD prices intact) to `45 / 800 / 2,200 / 6,200` and top-up packs to `500 / 1,600 / 3,800 / 9,000`, maintaining `>44%` annual and `>52%` monthly net contribution margin at 100% credit burn while letting Explorer complete a full end-to-end journey (`7 + 7 + 29 + 2 = 45 cr`) and preventing top-up cannibalization. Added data-preserving migration `0026` and updated external comparison snapshot date to `2026-12-31`.
