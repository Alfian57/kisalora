# Plans, Pricing & Quotas (canonical)

**Status:** proposed launch pricing from brainstorming, not validated by actual sales or final provider approval. USD initially for both locales, monthly billing only. Show local-language descriptions; do not promise local currency methods unless verified.

| Plan | Explorer | Starter | Creator | Studio |
|---|---:|---:|---:|---:|
| Monthly USD | 0 | 9 | 19 | 39 |
| Creative universes (account total, including archived retained) | 1 | 3 | 10 | 30 |
| Characters per universe | 3 | 10 | 30 | 100 |
| Locations per universe | 3 | 10 | 30 | 100 |
| Stories per universe | 1 | 5 | 15 | 50 |
| Scenes per story | 10 | 50 | 150 | 300 |
| Shots per scene | 5 | 15 | 30 | 50 |
| Storage total (decimal bytes) | 250 MB | 1 GB | 5 GB | 15 GB |
| Versions per logical asset (retained) | 2 | 5 | 15 | 30 |
| AI jobs pending + active, per account | 1 | 2 | 4 | 8 |
| AI credits | 30 one time | 400/month | 1,200/month | 3,000/month |
| Final MP4 render successful / billing month | 3 | 10 | 30 | 60 |
| Maximum final MP4 duration seconds | 30 | 60 | 180 | 300 |
| Maximum final MP4 resolution | 720p | 720p | 1080p | 1080p |
| Character reference kit | Basic | Full | Full | Full |
| Continuity checks | Basic | Basic | Advanced | Advanced |
| Image (standard + drafts) | Yes | Yes | Yes | Yes |
| Standard video | No* | Yes | Yes | Yes |
| Voice | Yes | Yes | Yes | Yes |
| AI Auto Caption (Speech-to-Text) | No | Yes | Yes | Yes |
| Premium image/video | No | No | Yes | Yes |
| AI individual-shot regenerate feature | No | Yes | Yes | Yes |
| Scene Sequencer | Yes | Yes | Yes | Yes |
| Priority internal queue | No | No | Yes | Yes |
| Original downloads | Yes | Yes | Yes | Yes |
| Project JSON/prompt/reference exports | Yes | Yes | Yes | Yes |
| Watermark added by Kisalora on MP4 export | Yes (top-right) | No | No | No |

* Explorer may spend previously purchased top-up credits on standard video generation after subscription lapse/downgrade, within Explorer quotas; welcome credits cannot fund video. No premium or final render unlock via top-up. Enforce eligible bucket for that generation.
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
| Small | 300 | 7 |
| Medium | 800 | 17 |
| Large | 2,000 | 39 |

No auto-charge/auto refill. Show estimated consumption examples and actual currency/fees at provider checkout. Subscription credit examples NON-additive: Starter 400 = 40 reference images OR eight 5s standard clips OR 16,000 characters voice; Creator 1,200 = 120 ref images OR 24 clips OR 48,000 chars; Studio 3,000 = 300 ref images OR 60 clips OR 120,000 chars. Starter sample: 10 ref images (100) + 5 clips (250) + 2,000 chars TTS (50) = 400; assumes no retries and 25 sec of usable video.

## Unit economics
Assumptions: all paid included credits used, API cost ceiling $0.005/credit, conservative payment/FX reserve 8% + $0.50/transaction, variable reserve for usage/failed AI/traffic/storage beyond fixed VPS. Not actual provider fees, projected profits or guaranteed margin.

| Per month | Starter | Creator | Studio |
|---|---:|---:|---:|
| Revenue | 9.00 | 19.00 | 39.00 |
| Included AI ceiling | 2.00 | 6.00 | 15.00 |
| Fee reserve | 1.22 | 2.02 | 3.62 |
| Other variable reserve | 0.75 | 1.50 | 3.00 |
| Contribution | 5.03 | 9.48 | 17.38 |
| Contribution % | 55.9% | 49.9% | 44.6% |

Fixed infra provisional $31–62/mo (VPS $25–45, encrypted backup $5–10, domain $1–2/mo equivalent, email $0–5, free monitoring initially); simulation $50/month. For 50 Starter, 40 Creator, 10 Studio: MRR $1,600, API ceiling $490, fee reserve $178, variable reserve $127.50, fixed $50, free signup reserve ($0.15 × 100 = $15), resulting $739.50 contribution after modeled costs. Formula: revenue minus each estimated cost. Excludes founder labor, marketing, taxes, unexpected refunds, churn, overage and possible storage scaling. Top-ups not included. 1,000 welcome grants fully consumed = up to $150 provider cost before other costs. Maintain prepaid provider balance/cash-flow reserve; do not assume merchant payouts are immediate.
Validate willingness to pay, generation yield (retries), disk use, payment approvals, actual costs before public launch. Admin monitors provider spend vs credits + actual money collected. No marketplace/annual/regional/one-project pricing in MVP.

## Implemented Grouped Models & Permanent Voucher Guardrail
- **Grouped AI catalog (22 models)**: Image, Video, LLM, and Audio models (including `audio-whisper` for paid-only AI Auto Caption at `5 credits/min`) are defined with tiering (`draft`, `standard`, `premium`), estimated provider cost (`estimated_cost_micro_usd`), and a strict `$0.0042/credit` API cost ceiling. Admin configures per-plan `allowedModelCodes`, `monthlyLlmCalls`, `modelMonthlyCaps`, `renderWatermark`, and `aiAutoCaption`.
- **Explorer plan safety**: Keeps `standardVideo: true`, `shots: 10`, `individualShotRegeneration: true`, `renders: 3`, `maxRenderSeconds: 30`, `maxRenderHeight: 720`, `renderWatermark: true`, and `aiAutoCaption: false`, restricted to cost-safe draft models (`image-draft`, `image-gpt-mini`, `video-seedance-lite-5s` capped at 1/month, `llm-deepseek-v3`, `llm-gemini-flash`, `voice-en`, `voice-id`). Free Explorer MP4 exports always embed a server-side Kisalora watermark in the top-right corner; paid plans (`Starter`, `Creator`, `Studio`) have `renderWatermark: false` and `aiAutoCaption: true` (requiring paid subscription or top-up credits; welcome credits are excluded).
- **Discount vouchers**: Admin-managed `vouchers` support `percentage`, `fixed`, and `percentage_capped` rules with active windows, usage caps, first-purchase limits, and a live minimum contribution margin check (`>= 20%` and `>= $1.00` unless explicitly overridden). Seeded forever-usable voucher **`KISALORA10`** provides 10% off capped at `$3.00` across eligible paid plans and top-ups while preserving positive contribution margin.
