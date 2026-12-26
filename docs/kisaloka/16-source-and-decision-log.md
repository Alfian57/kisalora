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
- Basic/advanced continuity rules detect structured state contradictions, not verified visual-perfect identity. Roadmap defers LLM story assistant, lip sync, marketplace, voice cloning and object storage scaling. Product name/domain/trademark clearance not performed.
- 2026-12-18 owner decision: include per-project collaboration using one permanent owner and email-bound, seven-day Editor/Reviewer invitations. Editor can change creative content; Reviewer is read-only. Upload, AI, rendering, billing and project lifecycle remain owner-only. Marketplace and configurable passes remain planned; public portfolio, project collaboration, and provider/billing live approval are separate readiness items.
- 2026-12-26 owner decisions (Complete Features + Dual Storage):
  - **1B (Migration Reset)**: Dev/production DB may be reset; all new DDL tables/columns were folded into `db/migrations/0022_generation_quotes_llm_provider_modes.sql` with synchronized `0022_snapshot.json` (zero Drizzle drift), dev DB reset/re-seeded, and all 6 Dodo Test Mode product mappings + `KISALORA10` restored.
  - **2B (Strictly Mutually Exclusive Dual Storage + Safe Phase 4)**: Full runtime support for BOTH `STORAGE_BACKEND=local` (never touches S3) and `STORAGE_BACKEND=s3` (zero permanent files under `STORAGE_ROOT/{users,templates,exports}`, ephemeral scratch cleaned in `finally`, no cross-backend fallback), plus 6 implemented Phase 4 features: Creator Marketplace, One-Project Pass (`$14`/30d), Regional Display Currencies (`USD/IDR/EUR/GBP/SGD/MYR`), Visual AI Consistency Analysis, AI Lip Sync (`fal-ai/latentsync`), and Organization / Team Workspaces. Explicitly excluded by policy/scope: Custom Voice Cloning, GPU Model Training, Social Auto-Posting OAuth.
  - **3A (Welcome Credits vs Explorer Video Trial)**: Explorer's `1×/month` `video-seedance-lite-5s` (`25 cr`) trial may spend welcome credits; all other video models, AI Auto Caption, and Marketplace purchases strictly exclude welcome credits.
  - **4A (Live-Verified Fal Models)**: Verified live on `fal.ai` and registered in `model-registry.ts`: `video-veo-fast-8s` (`fal-ai/veo3.1/fast/image-to-video`, `4s|6s|8s`, `200/300 cr`) and `video-lipsync` (`fal-ai/latentsync`, `50 cr`).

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
