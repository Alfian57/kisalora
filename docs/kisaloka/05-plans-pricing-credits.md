# Plans, Pricing & Quotas (canonical)

**Status:** owner-approved launch baseline (v4 — 2027-01-02 Option B quota expansion: Explorer 500 MB / 3 projects / 5 characters / 5 locations / 3 stories, Starter 5 projects; built on 2026-12-31 official provider pricing verification + credit quota recalibration + Explorer end-to-end trial + unlimited exports + all-plan top-ups). USD billing for both locales (with clean `.000` IDR psychological display anchors on `/id`), supporting **Monthly and Annual billing** with safe monthly credit drips on annual subscriptions.

| Plan | Explorer | Starter | Creator ⭐ | Studio |
|---|---:|---:|---:|---:|
| Monthly USD | 0 | 12.99 | 29.99 | 79.99 |
| Annual USD (effective/mo) | 0 | 119.88 ($9.99/mo) | 287.88 ($23.99/mo) | 767.88 ($63.99/mo) |
| Creative universes (account total, including archived retained) | 3 | 5 | 10 | 30 |
| Characters per universe | 5 | 10 | 30 | 100 |
| Locations per universe | 5 | 10 | 30 | 100 |
| Stories per universe | 3 | 5 | 15 | 50 |
| Scenes per story | 10 | 50 | 150 | 300 |
| Shots per scene | 10 | 15 | 30 | 50 |
| Storage total (decimal bytes) | 500 MB | 2 GB | 8 GB | 25 GB |
| Versions per logical asset (retained) | 2 | 5 | 15 | 30 |
| AI jobs pending + active, per account | 1 | 2 | 4 | 8 |
| AI credits | 45 one time | 800/month | 2,200/month | 6,200/month |
| Final MP4 render successful / billing month | Unlimited (`null`) | Unlimited (`null`) | Unlimited (`null`) | Unlimited (`null`) |
| Maximum final MP4 duration seconds | Unlimited (`null`) | Unlimited (`null`) | Unlimited (`null`) | Unlimited (`null`) |
| Maximum final MP4 resolution | 720p | 1080p | 1080p | 1080p |
| Collaborators per universe | 0 | 0 | 2 | 10 |
| Character reference kit | Basic | Full (6-view chained) | Full (6-view chained) | Full (6-view chained) |
| Continuity checks & Director | Basic + Jump Score | Last-Frame Relay + Auto-Weave | Full Continuity Director | Full Continuity Director |
| Image (standard + drafts) | Yes | Yes | Yes | Yes |
| Standard video | Yes (1× 720p trial/mo) | Yes | Yes | Yes |
| Voice | Yes | Yes | Yes | Yes |
| AI Auto Caption (Speech-to-Text) | No | Yes | Yes | Yes |
| Premium image/video | No | No | Yes | Yes |
| AI individual-shot regenerate feature | Yes | Yes | Yes | Yes |
| Scene Sequencer | Yes | Yes | Yes | Yes |
| Priority internal queue | No | No | Yes | Yes |
| Original downloads | Yes | Yes | Yes | Yes |
| Project JSON/prompt/reference exports | Yes | Yes | Yes | Yes |
| Watermark added by Kisalora on MP4 export | Yes (top-right) | No | No | No |

* **Welcome Credits vs Video (Owner Decision 3A / Recalibrated 2026-12-31):** Explorer's `45` one-time welcome credits cover one complete end-to-end workflow (`1×` 2K Master Character Sheet `7 cr` + `1×` 4–6 shot Storyboard Contact Sheet `7 cr` + `1×/month` `video-preview-4s` `veo-3.1-lite-generate-001` 4s 720p silent draft clip `29 cr` + `2×` Scene/Prompt LLM calls `2 cr` = `45 cr`; `allowWelcomeCredits: true`). All other video models and paid-only AI Auto Caption (`audio-scribe`) enforce `excludeWelcome: true` and require eligible subscription or top-up credits. Explorer may also spend previously purchased top-up credits on eligible video models after subscription lapse/downgrade, within Explorer quotas. No premium or final render unlock via top-up. Enforce eligible bucket for that generation.
All tiers: core manual Character/World/Asset/Story/Storyboard Studio, external uploads and prompt/workflow exports, version history within limits. Reference Basic: manual upload/reference slots and individual image generations within credits; Full: guided 6-view kit batch and approval workflow. Basic continuity validates required metadata/refs/current conflicts; Advanced compares scene-state transitions and dependency versions. Priority queue only affects internal scheduling, not provider SLA. Starter+ can regenerate an individual shot as a new asset version without rerendering others; Explorer can create new basic draft images and versions but not dedicated shot regeneration.

Clarification made for implementation: count active and archived projects toward capacity while restorable. Permanent project deletion immediately removes the project from the workspace and releases project count and storage capacity while preserving append-only ledger and billing audit dependencies. For undeclared limits (props, lore, relations, notes, dialogues), use reasonable input size/rate controls rather than advertising unlimited. Decide additional monetized quotas only with owner approval. Use decimal 1 GB = 1,000,000,000 bytes, MB = 1,000,000 bytes consistently.

## AI credit catalog (4 Active Providers, 40 Models — incl. Opt-In NexaBot)
Verified against official pricing & API documentation for **ElevenLabs Creator** (`elevenlabs.io`), **Google Vertex AI** (`cloud.google.com/vertex-ai/generative-ai/pricing`), **Alibaba Cloud Model Studio (International / Singapore `ap-southeast-1`, `alibabacloud.com`)**, and opt-in **NexaBot** (`nexabot.id`, disabled by default on fresh seed). OpenRouter and fal.ai are removed. Model labels in UI expose transparent real model names, tier tags (`Draft`/`Standard`/`Pro`), credit cost, and 1-line "best for" guidance; backend uses versioned catalog rows (`generation_model_catalog`). All 40 active models enforce the strict **`$0.0042/credit`** cost ceiling (`MODEL_API_COST_CEILING_MICRO_USD_PER_CREDIT = 4200`).

| Category | Model Code | Official Model / Provider | Pricing Unit | Credits | Verified Est. API Cost |
|---|---|---|---|---:|---:|
| Image (6) | `image-draft` | `z-image-turbo` (Alibaba) | per image | 4 | $0.015 |
| Image | `image-wan-standard` | `wan2.7-image` (Alibaba) | per image (2K) | 7 | $0.0275 |
| Image | `image-qwen-text` | `qwen-image-3.0` (Alibaba) | per image | 8 | $0.030 |
| Image | `image-reference` | `gemini-nano-banana-2.1` (Vertex AI) | 1K / 2K / 4K | 9 / 13 / 28 | $0.034 / $0.050 / $0.113 |
| Image | `image-nano-banana-3` | `gemini-nano-banana-3` (Vertex AI, Mask Inpaint default) | 1K / 2K / 4K | 10 / 14 / 28 | $0.034 / $0.050 / $0.113 |
| Image | `image-wan-pro` | `wan2.7-image-pro` (Alibaba, Mask Inpaint alt) | 2K / 4K | 19 | $0.075 |
| Video (7) | `video-preview-4s` | `veo-3.1-lite-generate-001` (Vertex AI, Explorer 1×/mo trial) | 4s/6s/8s 720p (1080p) | 29 (4s silent) / 7.25 cr/s | $0.03/s silent ($0.05/s audio) |
| Video | `video-happywan-draft` | `happywan` (Alibaba Singapore, multi-ref video) | 480p / 720p / 1080p (+ref secs) | 50 (5s 480p) / 10·20·40 cr/s | $0.0413/s (480p) · $0.0825/s (720p) · $0.1650/s (1080p) |
| Video | `video-omni-flash` | `gemini-omni-1.2-flash` (Vertex AI) | 3s–15s 720p/1080p + audio | 85 (5s 720p) / 17·25 cr/s | $0.07/s (720p) / $0.10/s (1080p) |
| Video | `video-wan-standard` | `wan2.7-i2v` / `wan2.7-t2v` (Alibaba Singapore, `driving_audio`) | 2s–15s 720p/1080p | 125 (5s 720p) / 25·38 cr/s | $0.10/s (720p) / $0.15/s (1080p) |
| Video | `video-veo-fast-8s` | `veo-3.1-fast-generate-001` (Vertex AI) | 4s/6s/8s | 200 (8s base) / 20 cr/s silent (25–30 audio) | $0.08/s silent ($0.10–$0.12/s audio) |
| Video | `video-veo-pro-8s` | `veo-3.1-generate-001` (Vertex AI) | 4s/6s/8s | 400 (8s base) / 50 cr/s silent (98 audio) | $0.20/s silent ($0.40/s audio) |
| Video | `video-lipsync` | `eleven_lipsync_v1` (ElevenLabs, per-sec, min 5s; locked in prod pending Dodo approval) | per second (min 5s) | 14 cr/s (70 min) | $0.055/s ($3.30/min) |
| LLM (6) | `llm-qwen-flash` | `qwen3.8-flash` (Alibaba, default scene/support/expander) | per call | 1 | ~$0.0020 ($0.15/$0.47 per 1M) |
| LLM | `llm-gemini-flash-lite` | `gemini-3.5-flash-lite` (Vertex AI, Vision sketch-to-shots) | per call | 2 | ~$0.0050 |
| LLM | `llm-qwen-plus` | `qwen3.7-plus` (Alibaba) | per call | 2 | ~$0.0050 ($0.40/$1.60 per 1M) |
| LLM | `llm-gemini-flash` | `gemini-3.8-flash` (Vertex AI, Vision consistency) | per call | 5 | ~$0.0180 ($1.50/$7.50 per 1M) |
| LLM | `llm-qwen-max` | `qwen4-max` (Alibaba) | per call | 4 | ~$0.0150 ($1.50/$4.50 per 1M) |
| LLM | `llm-gemini-pro` | `gemini-4-neon` (Vertex AI) | per call | 10 | ~$0.0380 |
| Audio (14) | `voice-flash`, `voice-en`, `voice-id`, `voice-v3`, `audio-dialogue`, `audio-sfx`, `audio-music`, `audio-video-to-music`, `audio-stem-separation`, `audio-scribe`, `audio-isolation`, `audio-voice-changer` *(locked in prod)*, `audio-voice-design`, `audio-dubbing` *(locked in prod)* | ElevenLabs Creator API (`eleven_v4_turbo`, `eleven_multilingual_v2`, `eleven_v4`, `eleven_v3`, `eleven_text_to_sound_v3`, `music_v2_5`, `scribe_v3`, `dubbing_v1`, `eleven_voice_changer_v2`) | per 1k chars / 30s / min | 6–85 cr (`audio-sfx`: 10 cr) | <= $0.0042/cr |

External upload, manual editing, prompt export, Smart Collage packing, Sharp sheet slicing, and timeline Color Match / Rough-Cut remain **0 credits**. Quote engine computes exact dynamic credits server-side from resolution, duration, audio mode, video reference duration, and character/minute length before reservation. Do not silently substitute providers or models.

## Entitlement mechanics
- Account plan entitlements versioned and evaluated server-side using verified billing state.
- Billing period from provider, immutable UTC start/end; Explorer welcome one time after verification, no recurring refill. Free internal monthly period for any explicitly defined periodic constraints (UTC calendar month).
- Paid cycle allocation once upon successful payment, expires at cycle end. Consume soonest-expiring grant first; use purchased top-up after subscription. A pending reservation keeps its grant allocation until reconciled; unused released expired allocation cannot become usable again. Generation price locked at reservation time.
- Plan changes use provider's confirmed effective date; avoid in-house prorating. For launch, schedule downgrade/cancel at period end, upgrades preferably effective at next cycle or paid proration only after verified payment; grant difference exactly once only if supported and designed. Block ambiguous changes rather than guessing. Expired subscription switches to Explorer.
- Purchased credits carry forward until spent while account/service active; do not intentionally lock them away after downgrade. No cash-out, transfer or refund promise beyond reviewed terms, and not currency. Top-up packs are purchasable by **all verified plans including Explorer** (matching `credit_topup_packs`). See payment provider approvals.
- Over-quota downgrade: retain data read/download/export and delete; block new resource creation, uploads/generation or changes increasing constrained usage until within limit. Do not auto-delete or remove approved versions. If more than one plan quota exceeded, explain all violations.
- New uploads/AI jobs reserve storage. Object counts and version creation checked in transaction. Count successful final renders once per period; reserve slots for pending jobs. Allow downloading an existing render without consuming new quota.
- Users cannot exploit multiple accounts for welcome credits: verified email/OAuth, rate limit, abuse detection and aggregate budget guard; no invasive device fingerprint by default.
- No "unlimited" claim. No credits for manual workspace features; manual render limit separate.
- All model catalog and price changes audited, historical jobs preserve snapshots, no retroactive price change. If revised costs exceed target, disable choice or reprice future quotes.

## Credit top-ups (Available to ALL Plans Including Explorer)
| Pack | Code | Credits | USD | IDR Display |
|---|---|---:|---:|---:|
| Starter Boost | `small` | 500 | $9.99 | Rp 185.000 |
| Creator Boost | `medium` | 1,600 | $27.99 | Rp 515.000 |
| Studio Boost | `large` | 3,800 | $59.99 | Rp 1.099.000 |
| Production Mega | `mega` | 9,000 | $129.99 | Rp 2.389.000 |

No auto-charge/auto refill. Top-ups are available to every verified user (including Explorer/Free accounts), remain valid while the user's Kisalora account is active (non-transferable and non-cashable), and are strictly preserved when Admin Scheduled Bonus Credit Resets replenish plan-bucket credits (`WELCOME`/`SUBSCRIPTION`/`BONUS_RESET`). Priced strictly above Studio's effective $/credit (`$0.0144/cr` Mega > `$0.0129/cr` Studio Monthly) so top-ups never cannibalize subscriptions. Show estimated consumption examples and actual currency/fees at provider checkout.

## Unit economics (verified multi-provider baseline — 2026-12-31 official rates: ElevenLabs Creator + Vertex AI + Alibaba Model Studio + Dodo Payments)
Assumptions: 100% credit burn, strict API cost ceiling `$0.0042/credit`, conservative Dodo international recurring + FX reserve `7.5% + $0.45/tx` (official Dodo international subscription card rate is `6.0% + $0.40`), variable reserve (`$0.75` Starter / `$1.80` Creator / `$4.50` Studio). All paid tiers maintain >44% net contribution margin on annual and >52% on monthly at 100% worst-case credit burn.

| Per month (100% burn) | Starter ($12.99 / $9.99 yr) | Creator ($29.99 / $23.99 yr) | Studio ($79.99 / $63.99 yr) |
|---|---:|---:|---:|
| Revenue (Monthly / Annual eff.) | $12.99 / $9.99 | $29.99 / $23.99 | $79.99 / $63.99 |
| Included AI credits | 800/mo | 2,200/mo | 6,200/mo |
| Included AI ceiling ($0.0042/cr) | $3.36 | $9.24 | $26.04 |
| Dodo Fee reserve (7.5% + $0.45) | $1.42 / $0.79 | $2.70 / $1.84 | $6.45 / $4.84 |
| Variable reserve | $0.75 | $1.80 | $4.50 |
| Net Contribution (Monthly) | **+$7.46 (57.4%)** | **+$16.25 (54.2%)** | **+$43.00 (53.8%)** |
| Net Contribution (Annual/mo) | **+$5.09 (51.0%)** | **+$11.11 (46.3%)** | **+$28.61 (44.7%)** |

Fixed infrastructure baseline: ~$55–65/mo (4 vCPU/8 GB VPS $35–45, encrypted offsite Restic SFTP backup $10–15, domain $2). Annual subscriptions drip credits monthly (`credit_cycles_granted` 1..12) to eliminate Day-1 chargeback exposure.

## Implemented Grouped Models, Creator Template Library, Vouchers & Scheduled Resets
- **Grouped AI catalog (40 models — ElevenLabs Creator + Google Vertex AI + Alibaba Cloud Model Studio + opt-in NexaBot)**: Audio & Lip Sync run on **ElevenLabs Creator** (`tts`, `dialogue`, `sfx`, `music`, `video_to_music`, `stem_separation`, `stt` Scribe v3, `audio_isolation`, `voice_changer` `/v1/speech-to-speech/{voice_id}`, `voice_design`, `dubbing` `dubbing_v1`, `lipsync` `eleven_lipsync_v1`). Image, Video, LLM, and Vision run natively on **Google Vertex AI** (Nano Banana 2.1/3, Veo 3.1 Lite/Fast/Standard, Gemini Omni 1.2 Flash, Gemini 3.5/3.8/4) and **Alibaba Cloud Model Studio** (Z-Image Turbo, Wan 2.7 Image/Pro, Qwen-Image 3.0, HappyWan multi-ref, Wan 2.7 I2V/T2V, Qwen 3.8/3.7/4), with 7 opt-in **NexaBot** models (`image-nexabot-muse2` 3 cr, `video-nexabot-omni` 6 cr flat, `video-nexabot-muse2` 10 cr flat, `llm-nexabot-chat` 1 cr, `voice-nexabot` 2 cr, `audio-nexabot-sfx` 2 cr, `audio-nexabot-music` 4 cr). **OpenRouter and fal.ai are completely removed.** Every model enforces the `$0.0042/credit` cost ceiling (including Explorer's 1×/mo `video-preview-4s` 4s 720p Draft Motion Preview at `29 cr <= 45 welcome cr` and 1-image 2K consolidated sheets on `image-wan-standard` at `7 cr`).
- **Unlimited Video Exports across all plans**: All tiers have `renders: null` and `maxRenderSeconds: null` (no monthly export cap and no duration cap). Explorer remains 720p with server-side Kisalora top-right watermark; Starter, Creator, and Studio render 1080p watermark-free (`720×1280` / `1080×1920` for `9:16` portrait).
- **Vouchers & 100% Free Plan Vouchers**: Admin-managed `vouchers` support configurable `maxTotalUses` (e.g., first 5 distinct users via `maxTotalUses: 5, maxUsesPerUser: 1`) or unlimited claims (`maxTotalUses: null`), plus `isFreePlanVoucher: true` (`100%` off, `$0.00` subtotal + `$0.00` external tax) while requiring a verified Dodo payment method for month-2 automatic billing. Auto-synced to Dodo Discounts API in `test`/`live` mode; all redemptions are logged and inspectable in Admin Voucher Logs.
- **Scheduled Bonus Credit Resets**: Admin schedules (`once`, `recurring_weekly`, `recurring_monthly` in `Asia/Jakarta UTC+7`) replenish plan-bucket credits (`WELCOME`/`SUBSCRIPTION`/`BONUS_RESET`) back to 100% of each user's active plan quota via append-only `BONUS_RESET` grants without touching `TOPUP` and `REFERRAL` balances.
- **Long-Form Filmmaking Cost Efficiency**: Zero-credit server/client operations cover Smart Collage packing (Sharp), 4-Face Casting Funnel panel slicing (4 cr total sheet on `image-draft` -> 0 cr crops), 2D Top-Down Spatial Map & 3D Pure Gray-Box Previs capture, Reference-Frame Color Match / Global LUT, Automated Rough-Cut, Grayscale/25% Silhouette Inspection, and Visual Script Supervisor / 3-Tier Slop Audits. Paid operations reuse the `$0.0042/cr` 4-provider catalog (`image-draft` 4 cr, `image-wan-standard` 7 cr, `image-nano-banana-3` 14 cr / `image-wan-pro` 19 cr localized mask inpainting, `video-preview-4s` 29 cr Pre-Prod Consistency Test, `audio-voice-design` Persona Vibe Voice Design without raw voice cloning).
