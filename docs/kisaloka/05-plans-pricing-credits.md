# Plans, Pricing & Quotas (canonical)

**Status:** owner-approved launch baseline (Dec 2026). USD billing for both locales (with IDR display estimates on `/id`), supporting **Monthly and Annual (20% off) billing** with safe monthly credit drips on annual subscriptions.

| Plan | Explorer | Starter | Creator ⭐ | Studio |
|---|---:|---:|---:|---:|
| Monthly USD | 0 | 12 | 29 | 79 |
| Annual USD (Save 20% · effective/mo) | 0 | 115 ($9.58/mo) | 278 ($23.17/mo) | 758 ($63.17/mo) |
| Creative universes (account total, including archived retained) | 1 | 3 | 10 | 30 |
| Characters per universe | 3 | 10 | 30 | 100 |
| Locations per universe | 3 | 10 | 30 | 100 |
| Stories per universe | 1 | 5 | 15 | 50 |
| Scenes per story | 10 | 50 | 150 | 300 |
| Shots per scene | 10 | 15 | 30 | 50 |
| Storage total (decimal bytes) | 250 MB | 2 GB | 8 GB | 25 GB |
| Versions per logical asset (retained) | 2 | 5 | 15 | 30 |
| AI jobs pending + active, per account | 1 | 2 | 4 | 8 |
| AI credits | 30 one time | 450/month | 1,400/month | 4,200/month |
| Final MP4 render successful / billing month | 3 | 15 | 40 | 100 |
| Maximum final MP4 duration seconds | 30 | 90 | 300 | 600 |
| Maximum final MP4 resolution | 720p | 720p | 1080p | 1080p |
| Collaborators per universe | 0 | 0 | 2 | 10 |
| Character reference kit | Basic | Full (6-view chained) | Full (6-view chained) | Full (6-view chained) |
| Continuity checks & Director | Basic + Jump Score | Last-Frame Relay + Auto-Weave | Full Continuity Director | Full Continuity Director |
| Image (standard + drafts) | Yes | Yes | Yes | Yes |
| Standard video | Yes (1× 480p trial/mo) | Yes | Yes | Yes |
| Voice | Yes | Yes | Yes | Yes |
| AI Auto Caption (Speech-to-Text) | No | Yes | Yes | Yes |
| Premium image/video | No | No | Yes | Yes |
| AI individual-shot regenerate feature | Yes | Yes | Yes | Yes |
| Scene Sequencer | Yes | Yes | Yes | Yes |
| Priority internal queue | No | No | Yes | Yes |
| Original downloads | Yes | Yes | Yes | Yes |
| Project JSON/prompt/reference exports | Yes | Yes | Yes | Yes |
| Watermark added by Kisalora on MP4 export | Yes (top-right) | No | No | No |

* **Welcome Credits vs Video (Owner Decision 3A):** Explorer's `1×/month` `video-seedance-lite-5s` (`25 cr`) trial **may** spend welcome credits (`excludeWelcome: false` for this trial model only). All other video models and paid-only AI Auto Caption enforce `excludeWelcome: true` and require subscription, top-up, project pass, or marketplace credits. Explorer may also spend previously purchased top-up credits on standard video generation after subscription lapse/downgrade, within Explorer quotas. No premium or final render unlock via top-up. Enforce eligible bucket for that generation.
All tiers: core manual Character/World/Asset/Story/Storyboard Studio, external uploads and prompt/workflow exports, version history within limits. Reference Basic: manual upload/reference slots and individual image generations within credits; Full: guided 6-view kit batch and approval workflow. Basic continuity validates required metadata/refs/current conflicts; Advanced compares scene-state transitions and dependency versions. Priority queue only affects internal scheduling, not provider SLA. Starter+ can regenerate an individual shot as a new asset version without rerendering others; Explorer can create new basic draft images and versions but not dedicated shot regeneration.

Clarification made for implementation: count active and archived projects toward capacity while restorable. Permanent project deletion immediately removes the project from the workspace and releases project count and storage capacity while preserving append-only ledger and billing audit dependencies. For undeclared limits (props, lore, relations, notes, dialogues), use reasonable input size/rate controls rather than advertising unlimited. Decide additional monetized quotas only with owner approval. Use decimal 1 GB = 1,000,000,000 bytes, MB = 1,000,000 bytes consistently.

## AI credit catalog (proposal)
Provider costs observed on fal official pages in Dec 2026; verify exact model IDs, licensing, limits, resolution and rates before enabling. Model labels in UI are friendly; backend uses versioned catalog. Costs are estimates (not guarantees); quote server-side per normalized input. Maximum cost target = $0.005/credit, with additional margin for failures and provider changes.

| Product | Candidate model | Unit | Credits | Illustrative API USD/unit |
|---|---|---|---:|---:|
| Draft image | FLUX.1 Schnell | output ≤1 billable MP | 2 | 0.003 |
| Reference image | Nano Banana edit | each image | 10 | 0.0398 |
| Premium image | Nano Banana 2 edit | each image | 20 | 0.08 |
| 6-view character reference kit | standard reference | 6 separate outputs | 60 | 0.2388 |
| Standard video | Kling 2.5 Turbo Standard | each 5 sec | 50 | 0.21 |
| Standard video | same | 10 sec | 100 | 0.42 |
| Premium video | Kling 3.0 Standard audio off | 5 sec | 100 | 0.42 |
| Premium video | same | 10 sec | 200 | 0.84 |
| Premium video | Veo 3.1 Fast (`fal-ai/veo3.1/fast/image-to-video`) | 4s / 6s / 8s (silent / native audio) | 200 / 300 (8s) | 0.80 / 1.20 |
| AI Lip Sync | LatentSync (`fal-ai/latentsync`) | video + audio up to 40s | 50 | 0.20 |
| Voice | ElevenLabs Multilingual v2 via fal | up to 1,000 provider-billed chars | 25 | up to 0.10 |
| AI Auto Caption | Whisper via `fal-ai/whisper` (paid plans only) | per started audio minute (`ceil(durationMs / 60000)`) | 5 | ~0.006/min |
| External upload, manual editing, prompt export | internal | action | 0 | 0 AI |

Draft restrict to 1 billable MP; exact allowed resolutions verified per model; never assume rounding in provider billing. For voice use 25 × ceil(provider-compatible character units / 1000) for a nonempty text; reject excess model limits. Batch dialogue only for same voice/version/language when appropriate. Premium video starts without native audio, voice is separate. Multi-output count × cost, show before submit. Character kit is 6 standard reference jobs or a parent job with six independently settled child outputs; reserve full estimate and respect job concurrency via dispatcher (waiting child jobs do not exceed per-user scheduling caps). Clarify partial kit: charge for successful available views only; failed views released. Do not silently charge extra on fallback.

## Entitlement mechanics
- Account plan entitlements versioned and evaluated server-side using verified billing state.
- Billing period from provider, immutable UTC start/end; Explorer welcome one time after verification, no recurring refill. Free internal monthly period for any explicitly defined periodic constraints (UTC calendar month).
- Paid cycle allocation once upon successful payment, expires at cycle end. Consume soonest-expiring grant first; use purchased top-up after subscription. A pending reservation keeps its grant allocation until reconciled; unused released expired allocation cannot become usable again. Generation price locked at reservation time.
- Plan changes use provider's confirmed effective date; avoid in-house prorating. For launch, schedule downgrade/cancel at period end, upgrades preferably effective at next cycle or paid proration only after verified payment; grant difference exactly once only if supported and designed. Block ambiguous changes rather than guessing. Expired subscription switches to Explorer.
- Purchased credits carry forward until spent while account/service active; do not intentionally lock them away after downgrade. No cash-out, transfer or refund promise beyond reviewed terms, and not currency. Top-up requires active paid subscription at purchase. See payment provider approvals.
- Over-quota downgrade: retain data read/download/export and delete; block new resource creation, uploads/generation or changes increasing constrained usage until within limit. Do not auto-delete or remove approved versions. If more than one plan quota exceeded, explain all violations.
- New uploads/AI jobs reserve storage. Object counts and version creation checked in transaction. Count successful final renders once per period; reserve slots for pending jobs. Allow downloading an existing render without consuming new quota.
- Users cannot exploit multiple accounts for welcome credits: verified email/OAuth, rate limit, abuse detection and aggregate budget guard; no invasive device fingerprint by default.
- No "unlimited" claim. No credits for manual workspace features; manual render limit separate.
- All model catalog and price changes audited, historical jobs preserve snapshots, no retroactive price change. If revised costs exceed target, disable choice or reprice future quotes.

## Credit top-ups
| Pack | Credits | USD |
|---|---:|---:|
| Small | 300 | 9 |
| Medium | 900 | 24 |
| Large | 2,400 | 59 |

No auto-charge/auto refill. Priced above Studio's effective $/credit so top-ups never cannibalize subscriptions. Show estimated consumption examples and actual currency/fees at provider checkout.

## Unit economics (verified Dec 2026 baseline)
Assumptions: 100% credit burn, strict API cost ceiling `$0.0042/credit`, conservative Dodo international recurring + FX reserve `7.5% + $0.45/tx`, variable reserve (`$0.75` Starter / `$1.80` Creator / `$4.50` Studio). Studio (`$79/mo`) serves as a high-value anchor that boosts Creator (`$29/mo`) conversion while remaining genuinely valuable for teams (4,200 cr/mo, 25 GB, 10 collaborators, 100× 10-min 1080p renders, Claude Sonnet 4.5).

| Per month (100% burn) | Starter ($12 / $9.58 yr) | Creator ($29 / $23.17 yr) | Studio ($79 / $63.17 yr) |
|---|---:|---:|---:|
| Revenue (Monthly / Annual eff.) | $12.00 / $9.58 | $29.00 / $23.17 | $79.00 / $63.17 |
| Included AI ceiling ($0.0042/cr) | $1.89 | $5.88 | $17.64 |
| Dodo Fee reserve (7.5% + $0.45) | $1.35 / $0.76 | $2.63 / $1.78 | $6.38 / $4.78 |
| Variable reserve | $0.75 | $1.80 | $4.50 |
| Net Contribution (Monthly) | **+$8.01 (66.8%)** | **+$18.69 (64.4%)** | **+$50.48 (63.9%)** |
| Net Contribution (Annual/mo) | **+$6.18 (64.5%)** | **+$13.71 (59.2%)** | **+$36.25 (57.4%)** |
| Free users subsidized (~$0.18 each) | ~44 / mo | ~103 / mo | ~280 / mo |

Fixed infrastructure baseline: ~$55–65/mo (4 vCPU/8 GB VPS $35–45, encrypted offsite Restic SFTP backup $10–15, domain $2). Only 4 Creator or 2 Studio subscribers cover baseline fixed costs plus free Explorer acquisition. Annual subscriptions drip credits monthly (`credit_cycles_granted` 1..12) to eliminate Day-1 chargeback exposure.

## Implemented Grouped Models, One-Project Pass, Marketplace & Permanent Voucher Guardrail
- **Grouped AI catalog (24 models)**: Image, Video (including live-verified `video-veo-fast-8s` at `fal-ai/veo3.1/fast/image-to-video` and `video-lipsync` at `fal-ai/latentsync`), LLM, and Audio models (including `audio-whisper` for paid-only AI Auto Caption at `5 credits/min`) are defined with tiering (`draft`, `standard`, `premium`), estimated provider cost (`estimated_cost_micro_usd`), and a strict `$0.0042/credit` API cost ceiling. Admin configures per-plan `allowedModelCodes`, `monthlyLlmCalls`, `modelMonthlyCaps`, `renderWatermark`, and `aiAutoCaption`.
- **One-Project Pass (`$14 USD`, 30 days)**: One-time single-universe boost that elevates the target universe's effective limits (`readEffectivePlan(..., universeId)`) to Creator capabilities (1080p, 300s, watermark-free MP4 renders, AI Auto Caption, advanced continuity, 2 collaborators, Creator entity quotas) and grants `+300` bonus `PROJECT_PASS` credits expiring with the pass. Refund/dispute webhooks and reconciliation immediately set `project_passes.revoked_at` and drop the universe back to the account's base plan.
- **Creator Marketplace & Regional Currency Display**: Moderated personal templates (`0–2,000` credits) use an atomic 80% seller / 20% platform credit split excluding `WELCOME` credits. Landing Pricing and Billing offer a regional display currency selector (`USD`, `IDR`, `EUR`, `GBP`, `SGD`, `MYR`) with explicit disclosure that all checkouts settle authoritatively in USD.
- **Explorer plan safety**: Keeps `standardVideo: true`, `shots: 10`, `individualShotRegeneration: true`, `renders: 3`, `maxRenderSeconds: 30`, `maxRenderHeight: 720`, `renderWatermark: true`, and `aiAutoCaption: false`, restricted to cost-safe draft models (`image-draft`, `image-gpt-mini`, `video-seedance-lite-5s` capped at 1/month and eligible for welcome credits per Decision 3A, `llm-deepseek-v3`, `llm-gemini-flash`, `voice-en`, `voice-id`). Free Explorer MP4 exports always embed a server-side Kisalora watermark in the top-right corner; paid plans (`Starter`, `Creator`, `Studio`) have `renderWatermark: false` and `aiAutoCaption: true` (requiring paid credits; welcome credits are excluded).
- **Discount vouchers**: Admin-managed `vouchers` support `percentage`, `fixed`, and `percentage_capped` rules with active windows, usage caps, first-purchase limits, and a live minimum contribution margin check (`>= 20%` and `>= $1.00` unless explicitly overridden). Seeded forever-usable voucher **`KISALORA10`** provides 10% off capped at `$3.00` across eligible paid plans and top-ups while preserving positive contribution margin.
