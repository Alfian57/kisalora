# Plans, Pricing & Quotas (canonical)

**Status:** owner-approved launch baseline (v2 — ElevenLabs migration + psychological pricing + unlimited exports + all-plan top-ups). USD billing for both locales (with clean `.000` IDR psychological display anchors on `/id`), supporting **Monthly and Annual billing** with safe monthly credit drips on annual subscriptions.

| Plan | Explorer | Starter | Creator ⭐ | Studio |
|---|---:|---:|---:|---:|
| Monthly USD | 0 | 12.99 | 29.99 | 79.99 |
| Annual USD (effective/mo) | 0 | 119.88 ($9.99/mo) | 287.88 ($23.99/mo) | 767.88 ($63.99/mo) |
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
| Final MP4 render successful / billing month | Unlimited (`null`) | Unlimited (`null`) | Unlimited (`null`) | Unlimited (`null`) |
| Maximum final MP4 duration seconds | Unlimited (`null`) | Unlimited (`null`) | Unlimited (`null`) | Unlimited (`null`) |
| Maximum final MP4 resolution | 720p | 1080p | 1080p | 1080p |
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

* **Welcome Credits vs Video (Owner Decision 3A):** Explorer's `1×/month` trial on `video-seedance-lite-5s` (`65 cr`) or `video-preview-4s` (`44 cr`, 480p 4s silent Draft Motion Preview) **may** spend welcome credits (`excludeWelcome: false` for these draft preview/trial models only). All other video models and paid-only AI Auto Caption enforce `excludeWelcome: true` and require subscription, top-up, project pass, or marketplace credits. Explorer may also spend previously purchased top-up credits on standard video generation after subscription lapse/downgrade, within Explorer quotas. No premium or final render unlock via top-up. Enforce eligible bucket for that generation.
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

## Credit top-ups (Available to ALL Plans Including Explorer)
| Pack | Code | Credits | USD | IDR Display |
|---|---|---:|---:|---:|
| Starter Boost | `small` | 300 | $9.99 | Rp 185.000 |
| Creator Boost | `medium` | 1,000 | $27.99 | Rp 515.000 |
| Studio Boost | `large` | 2,500 | $59.99 | Rp 1.099.000 |
| Production Mega | `mega` | 6,000 | $129.99 | Rp 2.389.000 |

No auto-charge/auto refill. Top-ups are available to every verified user (including Explorer/Free accounts), never expire, and are strictly preserved when Admin Scheduled Bonus Credit Resets replenish plan-bucket credits (`WELCOME`/`SUBSCRIPTION`/`BONUS_RESET`). Priced above Studio's effective $/credit so top-ups never cannibalize subscriptions. Show estimated consumption examples and actual currency/fees at provider checkout.

## Unit economics (verified v2 baseline — ElevenLabs + Dodo Payments)
Assumptions: 100% credit burn, strict API cost ceiling `$0.0042/credit`, conservative Dodo international recurring + FX reserve `7.5% + $0.45/tx`, variable reserve (`$0.75` Starter / `$1.80` Creator / `$4.50` Studio). All paid tiers maintain >57% net contribution margin at 100% credit burn.

| Per month (100% burn) | Starter ($12.99 / $9.99 yr) | Creator ($29.99 / $23.99 yr) | Studio ($79.99 / $63.99 yr) |
|---|---:|---:|---:|
| Revenue (Monthly / Annual eff.) | $12.99 / $9.99 | $29.99 / $23.99 | $79.99 / $63.99 |
| Included AI ceiling ($0.0042/cr) | $1.89 | $5.88 | $17.64 |
| Dodo Fee reserve (7.5% + $0.45) | $1.42 / $0.79 | $2.70 / $1.84 | $6.45 / $4.84 |
| Variable reserve | $0.75 | $1.80 | $4.50 |
| Net Contribution (Monthly) | **+$8.93 (68.7%)** | **+$19.61 (65.4%)** | **+$51.40 (64.3%)** |
| Net Contribution (Annual/mo) | **+$6.55 (65.6%)** | **+$14.47 (60.3%)** | **+$37.01 (57.8%)** |

Fixed infrastructure baseline: ~$55–65/mo (4 vCPU/8 GB VPS $35–45, encrypted offsite Restic SFTP backup $10–15, domain $2). Annual subscriptions drip credits monthly (`credit_cycles_granted` 1..12) to eliminate Day-1 chargeback exposure.

## Implemented Grouped Models, One-Project Pass, Marketplace, Vouchers & Scheduled Resets
- **Grouped AI catalog (31 models — ElevenLabs + OpenRouter)**: All image, video, lip-sync, voice, and advanced audio models run exclusively on **ElevenLabs API** (`flows_image`, `flows_video`, `lipsync`, `tts`, `dialogue`, `sfx`, `music`, `video_to_music`, `stem_separation`, `stt` Scribe v2 replacing Whisper, `audio_isolation`, `voice_changer`, `voice_design`, `dubbing`) with OpenRouter preserved for LLM models. Every model enforces the `$0.0042/credit` cost ceiling (including `video-preview-4s` Draft Motion Preview at `44 cr` / `$0.0040/cr` and 1-image 2K consolidated sheets on `image-seedream-lite` at `8 cr` / `$0.0040/cr`). `fal.ai` has been completely removed.
- **One-Project Pass (`$14.99 USD`, 30 days)**: One-time single-universe boost that elevates the target universe's effective limits (`readEffectivePlan(..., universeId)`) to Creator capabilities (1080p watermark-free MP4 renders, AI Auto Caption via Scribe, advanced continuity, 2 collaborators, Creator entity quotas) and grants `+300` bonus `PROJECT_PASS` credits expiring with the pass.
- **Unlimited Video Exports across all plans**: All tiers have `renders: null` and `maxRenderSeconds: null` (no monthly export cap and no duration cap). Explorer remains 720p with server-side Kisalora top-right watermark; Starter, Creator, and Studio render 1080p watermark-free (`720×1280` / `1080×1920` for `9:16` portrait).
- **Vouchers & 100% Free Plan Vouchers**: Admin-managed `vouchers` support configurable `maxTotalUses` (e.g., first 5 distinct users via `maxTotalUses: 5, maxUsesPerUser: 1`) or unlimited claims (`maxTotalUses: null`), plus `isFreePlanVoucher: true` (`100%` off, `$0.00` subtotal + `$0.00` external tax) while requiring a verified Dodo payment method for month-2 automatic billing. Auto-synced to Dodo Discounts API in `test`/`live` mode; all redemptions are logged and inspectable in Admin Voucher Logs.
- **Scheduled Bonus Credit Resets**: Admin schedules (`once`, `recurring_weekly`, `recurring_monthly` in `Asia/Jakarta UTC+7`) replenish plan-bucket credits (`WELCOME`/`SUBSCRIPTION`/`BONUS_RESET`) back to 100% of each user's active plan quota via append-only `BONUS_RESET` grants without touching `TOPUP`, `REFERRAL`, `MARKETPLACE`, or `PROJECT_PASS` balances.
- **Long-Form Filmmaking Cost Efficiency**: Zero-credit server/client operations cover Smart Collage packing (Sharp), 4-Face Casting Funnel panel slicing (5 cr total sheet -> 0 cr crops), 2D Top-Down Spatial Map & 3D Pure Gray-Box Previs capture, Reference-Frame Color Match / Global LUT, Automated Rough-Cut, Grayscale/25% Silhouette Inspection, and Visual Script Supervisor / 3-Tier Slop Audits. Paid operations reuse the existing `$0.0042/cr` catalog (`image-draft` 5 cr, `image-seedream-lite` 8 cr, `image-gpt-2` localized mask inpainting, `video-preview-4s` 44 cr Pre-Prod Consistency Test, `audio-voice-design` Persona Vibe Voice Design without raw voice cloning).
