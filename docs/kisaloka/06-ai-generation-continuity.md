# AI Generation, Provider Abstraction & Continuity

## Generation provider abstraction
Kisalora uses a clean **3-provider multi-provider architecture** (`modules/generation/providers/registry.ts`) with model-bound routing (never silently substituting providers or models on retry) and deterministic local mock defaults (`AI_PROVIDER_MODE=mock`, `AI_LLM_PROVIDER_MODE=mock`). **OpenRouter and fal.ai are completely removed.**

### Implemented 3-provider slice (ElevenLabs Creator + Google Vertex AI + Alibaba Cloud Model Studio)
The server/worker registry maps all **33 active models** from `generation_model_catalog` (registry + DB override + multi-provider catalog sync via `POST /api/v1/admin/models/sync`):
- **Google Vertex AI (`modules/generation/providers/vertex.ts`, `vertex-auth.ts`)**:
  - **Image**: Nano Banana 2.1 (`image-reference`, `gemini-nano-banana-2.1`, up to 14 refs, 1K/2K/4K), Nano Banana 3 (`image-nano-banana-3`, `gemini-nano-banana-3`, default Localized Mask Inpainting, 1K/2K/4K).
  - **Video**: Veo 3.1 Lite (`video-preview-4s`, `veo-3.1-lite-generate-001`, 29 cr 4s 720p silent — Explorer 1×/mo trial), Gemini Omni 1.2 Flash (`video-omni-flash`, `gemini-omni-1.2-flash`), Veo 3.1 Fast (`video-veo-fast-8s`, `veo-3.1-fast-generate-001`), Veo 3.1 Standard (`video-veo-pro-8s`, `veo-3.1-generate-001`). Long-running video polls via `fetchPredictOperation` supporting inline base64 or optional authenticated GCS output (`gs://...`).
  - **LLM & Vision**: Gemini 3.5 Flash-Lite (`llm-gemini-flash-lite`, Sketch-to-Shots Vision), Gemini 3.8 Flash (`llm-gemini-flash`, Visual Consistency QA), Gemini 4 Neon (`llm-gemini-pro`, premium story reasoning).
  - **Auth**: Supports BOTH server-side ADC / Workload Identity Federation (`GOOGLE_APPLICATION_CREDENTIALS`) AND AES-256-GCM encrypted GCP Service Account / WIF JSON uploaded in Admin > AI Providers (`provider_api_keys`), processed 100% in memory via `google-auth-library` (zero temp files on disk).
- **Alibaba Cloud Model Studio International (`modules/generation/providers/alibaba.ts`)**:
  - **Image**: Z-Image Turbo (`image-draft`, `z-image-turbo`, 4 cr), Wan 2.7 Image (`image-wan-standard`, `wan2.7-image`, 7 cr 2K sheets), Qwen-Image 3.0 (`image-qwen-text`, `qwen-image-3.0`, 9 cr typography/posters), Wan 2.7 Image Pro (`image-wan-pro`, `wan2.7-image-pro`, 19 cr alt Mask Inpaint).
  - **Video**: HappyWan Multi-Ref (`video-happywan-draft`, `happywan-r2v-v1`, multi-ref video + character video ID), Wan 2.7 Standard (`video-wan-standard`, `wan2.7-i2v` / `wan2.7-t2v`, native `driving_audio` + start/end frame).
  - **LLM**: Qwen 3.8 Flash (`llm-qwen-flash`, default scene generator, prompt expander, and support chatbot), Qwen 3.7 Plus (`llm-qwen-plus`), Qwen 4 Max (`llm-qwen-max`).
- **ElevenLabs Creator (`modules/generation/providers/elevenlabs.ts`)**:
  - **Audio Lab (14 models)**: TTS Flash v2.5 (`voice-flash`), Multilingual v2 (`voice-en`, `voice-id`), Eleven v3 (`voice-v3`), Text-to-Dialogue (`audio-dialogue`), Sound Effects v2 (`audio-sfx`), AI Music (`audio-music`), Video-to-Music (`audio-video-to-music`), Stem Separation (`audio-stem-separation`, 2/6 stems), Scribe v3 Speech-to-Text (`audio-scribe`), Audio Isolation (`audio-isolation`), Speech-to-Speech Voice Changer (`audio-voice-changer` via `POST /v1/speech-to-speech/{voice_id}`), Voice Design (`audio-voice-design`), and Audio Dubbing (`audio-dubbing` via `dubbing_v1`).
  - **Lip Sync**: ElevenLabs Lip Sync v1 (`video-lipsync`, `eleven_lipsync_v1`, per-second billing `14 cr/s`, min 5s = `70 cr`, toggleable in Admin). All ElevenLabs Flows image/video endpoints (requiring Pro) are removed.
- **Multi-Provider Encrypted Credential Pool & Dynamic Config (`modules/generation/providers/key-pool.ts`, `config-store.ts`)**:
  - Admin manages all 3 providers in **Admin → AI Providers** (`/admin/ai-providers`), protected by Admin role, same-origin checks, and **15-minute Step-Up Password Re-Authentication** (`POST /api/v1/admin/reauth`).
  - `ai_provider_configs` stores dynamic per-provider enablement, allowlisted regions/workspaces/locations/GCS URIs/data residency (anti-SSRF — never arbitrary raw URLs), and server-side per-job/daily/monthly budget caps.
  - `provider_api_keys` stores AES-256-GCM + AAD + HKDF-SHA256 encrypted secrets using a dedicated `SECRETS_ENCRYPTION_KEY` (zero fallback to `BETTER_AUTH_SECRET`). Execution uses `pg_advisory_xact_lock`, sticky-until-error failover, error classification (`AUTH_INVALID`, `QUOTA_OR_BILLING`, `RATE_LIMIT`, `MODEL_PERMISSION`, `PROVIDER_OUTAGE`, `BAD_REQUEST`), cooldowns, auto-disable after 5 consecutive auth failures, and strict `preferredKeyId` job ownership pinning during polling.
  - `ai_provider_spend_ledger` tracks atomic server-side `RESERVED` / `COMMITTED` / `RELEASED` USD spend per provider across media jobs, scene generation, visual consistency, sketch-to-shots, prompt expansion, and support chat.
- **Camera Angles, Smart Auto & Higgsfield Trailer Studio**:
  - Scenes and shots support `cameraAngleMode: "auto" | "manual"` and 17 camera angle presets (`modules/story/camera-angles.ts`), automatically compiled into prompts, reference casting, and AI Scene Generator blueprints.
  - `POST /api/v1/universes/:id/smart-auto` (`modules/ai/smart-auto.ts`) recommends model, aspect ratio, camera angle, duration, and tailored creative prompts for beginners across AI Workbench, Audio Lab, and Trailer Studio.
  - Trailer Studio (`modules/trailer/{contracts,director,service}.ts`, `/studio/universes/[id]/trailer`) builds fast-paced Higgsfield-style commercial ads (`0.7s–2.0s` whip-cuts, kinetic typography, bass-drop pacing) in both `remix_existing` and `generate_fresh` modes directly into an editable Sequencer timeline.

**AI Pipeline Hardening (Implemented):**
- **SSRF & Redirect Guard (`lib/net/ssrf.ts`)**: All ElevenLabs output downloads enforce `assertSafePublicHttpsUrl` (HTTPS-only, allowlisted ElevenLabs/storage hostnames, DNS lookup blocking loopback/private/link-local/CGNAT/ULA/IPv4-mapped IPv6/NAT64/cloud metadata, and `redirect: "error"`).
- **ElevenLabs HMAC-SHA256 Webhooks**: When `ELEVENLABS_WEBHOOK_ENABLED=true`, `POST /api/webhooks/elevenlabs` verifies ElevenLabs HMAC-SHA256 signatures (`elevenlabs-signature: t=...,v0=...`, `5 min` replay window, incremental `1 MB` body cap, DB IP rate limit) and accelerates outbox pickup while polling remains as fallback.
- **Admin `RECONCILIATION` Job Resolution**: `POST /api/v1/admin/generation-jobs/:id/resolve` lets admins auditedly `release` stuck reservations or `recover` provider results directly from Admin Overview.
- **Asset Lineage Provenance (`asset_dependencies`)**: Generation outputs, zero-credit FFmpeg tail-frame extractions (`video_to_tail_frame`), and MP4 renders (`clip_to_render`) persist immutable provenance edges surfaced in the Asset Library inspector.
- **Visual AI Consistency Analysis (`modules/story/visual-consistency.ts`)**: Evaluates active shot visuals (`production.pictureId` or tail frame) against approved character/location references using deterministic Sharp palette/luminance/aspect analysis (`mock` / `sharp_heuristic`), with optional live Vertex AI Gemini Vision (`llm-gemini-flash`) augmentation strictly gated by explicit `providerProcessingAccepted: true`, `owner|editor` role, `limits.advancedContinuity`, and Vertex provider budget reservation.

### Continuity, Cheap Scene Preview & Token Efficiency Engine (Implemented)
- **Hybrid 2-Tier Cheap Scene Animation Preview (`modules/generation/scene-preview.ts`, `sheet-slicer.ts`, `scene-animatic-player.tsx`)**:
  - **Tier 1A (0-credit In-Browser Scene Animatic Player)**: Plays all shots in a scene sequentially with live CSS/GPU camera motion mapped from `cameraAngle` & `cameraMovement`, synchronized dialogue audio + captions, wireframe fallback when 0 images exist, and 1-click handoff to Sequencer for 0-credit MP4 export.
  - **Tier 1B (1-Image Scene Storyboard Contact Sheet, `5–20 cr` for 2–6 shots)**: `POST /api/v1/scenes/:id/preview-sheet` generates ONE `16:9` 2K contact sheet (`2×2` or `3×2`) and auto-slices each panel at **0 credits using Sharp** (`sliceGridImageToBuffers`) into `shots.production.previewPictureId` without overwriting approved production frames.
  - **Tier 2 (Low-Cost Draft Motion Video, `29 cr`)**: `POST /api/v1/shots/:id/draft-preview` runs `video-preview-4s` (`veo-3.1-lite-generate-001`, 720p, 4s, silent) into `shots.production.previewVideoId`, with 0-credit promotion (`action: "promote"`) and 1-click **Upgrade to Production Generate**.
- **Consolidated 1-Image Asset Sheets**:
  - **Character Studio**: Uses a 2-card consolidated reference studio: **Master Character Sheet** (`masterSheet`, 1 single `16:9` 2K image covering Face Close-Up + Headless Front/Back turnaround or classic full turnaround = `~85%` credit savings) + **Consolidated Accessories Sheet** (`accessoriesSheet`, 1 flat-lay photo combining ALL listed `accessoryItems[]`). Legacy 10-slot single-angle turnaround slots have been removed.
  - **Character Lookbook Sheet**, **Location Multi-Angle Sheet** (`locationMultiAngle: true`), and **World Props Consolidated Sheet** (`POST /api/v1/universes/:id/props-sheet`, 2–8 props in 1 image + 0-credit Sharp slicing).
- **10-Point System-Wide Token Efficiency Engine (`kisalora-harness-v5`)**:
  1. Master-Sheet-First Single-Reference Casting (`reference-caster.ts`: 1 `masterSheet`/char, `accessoriesSheet` attached only when shot text/props mention accessories/held items).
  2. In-Memory Sharp Reference Downscaling (`elevenlabs.ts`: `<=1536px` standard / `<=2048px` sheets, WebP q88) keeping private originals untouched.
  3. Compact Scene LLM Payload (`scene-task.ts`: removes duplicated `canon` and visual-only `negativePrompt`, cutting ~45–55% LLM input tokens).
  4. Compact Prompt Harness v5 & RAG Pruning (`prompt-harness.ts`, `rag.ts`: clause deduplication, zero-score lore exclusion, single-character non-visual stripping, `estimatePromptTokens()`).
  5. Provider-Native Context Efficiency & Per-Provider Spend Accounting (`vertex.ts`, `alibaba.ts`, `budget.ts`: native structured JSON output, actual token-to-micro-USD reconciliation on `ai_provider_spend_ledger`).
  6. ElevenLabs TTS Hygiene & 1-Call Scene Dialogue Batch (`sanitizeTtsText()` strips zero-width chars and non-v3 stage cues; `POST /api/v1/scenes/:id/dialogue-batch` batches up to 20 scene dialogue lines into one `audio-dialogue` call).
  7. Zero-Credit Duplicate Approved Asset Reuse Guard (`generation/service.ts` + `QuotePreFlightPanel` warns before spending credits when an identical approved asset already exists).
  8. Visual Consistency Vision Cap (`visual-consistency.ts`: prefers `masterSheet`, caps Vertex AI Vision inputs to max 3 refs, 15-min result cache).
  9. Support Chat Zero-Token Curated FAQ Short-Circuit (`support/chat-service.ts` with budget-capped Vertex/Alibaba LLM fallback to RAG-only).
  10. Cost-Optimal Smart Auto Defaults (`smart-auto.ts`: `image-wan-standard` 7 cr 2K / `video-preview-4s` 29 cr 720p / `llm-qwen-flash` 1 cr).
- **Single-Pass Prompt Compiler (`kisalora-harness-v5`)**: Token-priority ordering guarantees Shot Action, Continuity Relay, and Negative Anti-Drift constraints are never truncated at model character limits, with automatic anti-drift fallback clauses when `supportsNegativePrompt: false`.
- **Chronological Zero-Leakage RAG**: Context retrieval accepts `sceneId`/`shotId` to pull only preceding scenes, `locationConnections` route notes, story narrative excerpt, and short character names (`>= 2` chars).
- **Automatic Last-Frame Relay (Zero-Credit)**: On every completed video job, the worker extracts the final frame via FFmpeg (`modules/generation/frame-extractor.ts`), persists it into private storage, and records the derived asset lineage. Selecting an approved video take updates `shots.tail_frame_asset_id`. Storyboard generation exposes one-click "Relay Previous Shot Last Frame" and compatible Start→End Frame interpolation (`endReferenceId` / `tail_image_url`), while Sequencer assembly holds the tail for at most 500 ms and marks any remaining footage gap.
- **6-Axis Scene Continuity Bridge Director (`modules/story/continuity-bridge.ts`)**: Evaluates spatial jumps (e.g., exterior bridge → interior room teleportation), temporal/lighting drift, wardrobe/prop mismatches, momentum whiplash, camera-axis/180° reversals, and visual anchor readiness. Exposes `GET /api/v1/stories/[id]/continuity-audit` and `POST /api/v1/scenes/[id]/bridge-shot` for one-click **Insert Bridge Shot**, **Auto-Weave Arrival**, and **Cut Grammar** (`j-cut`, `l-cut`, `dissolve`, `match-cut`, `time-skip`, `fade`, `continuous`) that flow straight into Sequencer assembly (including J-Cut audio pre-lap, 80ms audio fades, scene markers, and transition-safe FFmpeg chunk splits).
- **Consolidated Auto-Reference Casting & Anchor-First Reference Kits**: `modules/ai/reference-caster.ts` prioritizes each character's `masterSheet` (falling back to the character portrait if no sheet exists) and attaches `accessoriesSheet` when shot direction or props call for accessory detail, while Reference Kit queues `masterSheet` first when no approved anchor exists so `accessoriesSheet` locks to the same character identity.

The local adapter provides deterministic mock images, tonal audio, and MP4 fixtures explicitly labeled `MOCK` for local development and automated testing. In live mode, explicit provider processing consent is required in the UI before prompts and selected references are sent to the configured AI provider (Google Vertex AI, Alibaba Cloud Model Studio, or ElevenLabs), and every request passes automated pre-generation safety screening enforcing Kisalora's Acceptable Use Policy.

Suggested contracts (types conceptual):
```ts
interface GenerationProvider {
  submit(input: NormalizedGenerationInput, context: SubmissionContext): Promise<ProviderSubmission>;
  getStatus(requestId: string): Promise<ProviderStatus>;
  getResult(requestId: string): Promise<ProviderResult>;
  cancel(requestId: string): Promise<CancelResult>;
}
interface ModelCatalogEntry {
  id: string;
  provider: string;
  endpoint: string;
  kind: 'image' | 'video' | 'voice';
  tier: 'draft' | 'standard' | 'premium';
  creditRuleVersion: number;
  enabled: boolean;
}
```
- Capability catalog contains normalized supported sizes, duration, inputs, voice options, explicit output count, source count, max chars, allowed plans, cost estimates, provider pricing date, timeout.
- Capabilities and endpoints are verified against the active 3-provider catalog (Google Vertex AI, Alibaba Cloud Model Studio, ElevenLabs Creator). Never silently substitute more expensive models or use unsupported options.
- API keys are server-only; frontend cannot choose arbitrary endpoint, payload, URL or price. Never provide raw provider outputs/headers/keys to clients.
- Mock returns deterministic fixture media or a simulated failure/status and marks output as MOCK; no external calls. Real provider explicitly activated and budget caps configured. Fixture assets not a promise of true model consistency.

## Context/prompt builder
Assemble scoped and versioned prompt context from approved universe style, character identity, selected appearance version, location, prop states, scene and shot direction, user notes, and negative constraints supported by chosen endpoint. Escape/validate user text lengths; no executing embedded instructions or unsafe arbitrary URLs. Identity vs mutable state precedence: canonical identity stable; appearance version controls outfit/changeable features; explicitly authorized scene state overrides allowed fields; conflicts visible before generation. Save normalized snapshot, not only dynamic IDs.

Reference kit workflow:
1. User sets canonical profile or uploads anchor reference.
2. Choose six slots (front/back/profile/three-quarter/expression/pose); use reference-capable model with approved anchor. If no anchor, create draft or upload first. Charge separately for any draft; kit price covers six reference outputs.
3. Each slot has input snapshot, output asset version and approval. Generate sequentially or bounded parallel through parent job; partial successes visible, failed portions credited back.
4. Reuse approved versions in later shots. When a new identity version is approved, mark affected drafts stale, preserve accepted history.

Camera/scene context: approved character identities, location angle/time/weather, fixed visual style, shot camera framing/action/motion, scene state, explicit forbidden unintentional changes. No "100% consistent" guarantee. Avoid claiming the AI can enforce a particular face or enforce continuity across arbitrary models.

## Structural continuity service
Data: canonical character version, mutable appearance version, prop versions, location version, ordered scenes, state_before/state_after snapshots and per-shot selections. Each snapshot can represent clothing, held items, injuries/condition (fictional), location and time, weather, possession and deliberate changes as typed fields or bounded JSONB. Compare structured values; do not infer unsupported facts from raw generated images in initial implementation.

Examples:
- Scene 1 ends with Elara holding amber pendant, Scene 2 starts without pendant and lacks a transition note → PROP_STATE_MISMATCH.
- Shot references unapproved or superseded character version → REF_UNAPPROVED or REF_STALE.
- Scene refers to missing location ref → MISSING_LOCATION_REF.
- Character wearing winter cloak in previous scene now has rain-wet outfit but scene transition specifies entering rain → valid.
- Rule conflicts vs canonical portrait or outfit selection → IDENTITY_OR_APPEARANCE_CONFLICT.
Basic: required/missing approved refs; current conflicts (single shot/scene).
Advanced: compare adjacent scenes, state transitions, dependency changes, inconsistent prop possession/location/time. Warn with rule ID, object, old/new values, expected behavior and recommended resolution. User can acknowledge intended changes. Save inputs hash/rule version; new data invalidates acknowledgment. Hard block only malformed/unsafe inputs, permission/quota/billing errors; warnings can be acknowledged.

## Job lifecycle (persistent)
```
QUEUED -> SUBMITTED -> PROCESSING -> DOWNLOADING -> COMPLETED
                       |                   |
                       +-------> FAILED <--+
QUEUED -> CANCELLED
```
Cancellation after submission is requested, not instantly final; provider confirmation or reconciliation determines actual result. Persist status, progress if known, job ID, provider request ID, pricing snapshot, reference/version IDs, timestamps, attempts, error code, correlation ID and safe logs. Do not fabricate percentage.
- POST quote: validates plan/parameters/refs, returns exact credit estimate, expiry/version, safe settings, warning summary and storage estimate.
- POST generate with quote/version + idempotency key. Transaction revalidates entitlement, ledger balance, job cap, storage reservation, catalog and budget. Insert domain job + transactional outbox; commit before dispatch. Outbox relay sends to pg-boss; unique domain ID and periodic reconciliation cover enqueue failure/worker crash.
- Worker claims job, creates attempt before external call, submits provider async, stores request ID. On uncertain submission do NOT resubmit blindly; reconcile provider logs/status or escalate. If provider cannot guarantee idempotent submission, prefer review over paying twice.
- Webhook verifies provider signature against raw body, request ID and trusted event. Persist event/inbox and respond quickly; enqueue finalization. Polling reconciliation handles delayed/missing webhook with backoff + rate limits. Repeated/out-of-order events must not duplicate generation, charge or file creation.
- Download output from trusted provider origin with size/time/redirect limits + SSRF protections (10/13); stream temp file, validate MIME/duration, hash, atomic rename, register asset/version, then settle ledger/storage. If result fetch fails, retry download/finalization (not generation).
- COMPLETED means private file is safely persisted + metadata and credit settlement committed; if output unavailable, release reserved credits after reconciliation. Log provider charge incurred on unusable output as operational loss. Don’t report success solely because provider returned a URL.
- Failed/cancelled job: release unused reservation after terminal confirmation; partial kit charges successful usable outputs only. User-paid regenerate is new explicit quote/job; operational retry is same logical job.
- Supervisor: provider/global concurrency, per-account pending/active limit, bounded render workers, daily/monthly cost budget; priority internal queue with fair scheduling. Queue retries bounded + exponential backoff with dead-letter/admin review; fail closed if budget or provider prices unknown.

## External mode & portability
Export zip with manifest schemaVersion, selected object/version IDs, portable prompt(s) as JSON/MD/plain text, reference images and original files (opt-in scope), intended model/capability notes, asset checksums. Do not export secrets or provider URLs. User can upload output and add source/prompt metadata, then approve. External generation may cost user elsewhere; Kisalora charges no credits for manual export/import. Never represent external service costs or licenses as included.

## Data transmission
Private sources stay locally at rest; for inference, send only selected refs via provider temporary upload or time-scoped one-purpose signed URLs if supported. Avoid public user asset URLs. Expiry must accommodate provider queue and worker download with safety buffer; remove/revoke when safe. Configure provider request history/media retention and disclose provider processing; no claim of zero data retention without verified contractual coverage. Never allow unconsented voice/likeness cloning or deepfake use.

### Persistent storyboard and caption generation
Scene and caption estimates produce a five-minute server quote. Submission consumes an idempotency key and creates a generation job and transactional outbox entry. The worker persists the validated structured result before settling the credit reservation. The job detail endpoint exposes the result to its owner. Scene commits and caption applications check the originating story and revision. A repeated scene commit returns the saved scene. Caption results preserve timeline revision and apply through the timeline service.

The scene task checks shot count, allowed character and location UUIDs, duration, dialogue language and timing, duplicate actions, and required inherited state. The worker may request one corrective completion using the validation feedback. These checks cover structural and observable continuity rules. Creative quality still requires creator review.

Live scene generation requires explicit provider consent and configured LLM maximum job, daily and monthly budgets (`AI_LLM_MAX_JOB_MICRO_USD`, `AI_LLM_DAILY_BUDGET_MICRO_USD`, `AI_LLM_MONTHLY_BUDGET_MICRO_USD`). The quote reserves budget for two calls. Mock generation remains deterministic.

Generated character reference candidates remain unapproved until a creator approves a candidate. The selected video take determines the usable tail-frame link. Visual statistics report unavailable comparisons when no linked approved reference is available.

### Image-to-video guardrails

For shot video quotes, automatic references prioritize the approved current shot picture, then a compatible approved previous frame. Relay eligibility compares cast versions, location, cut grammar, structured props, wardrobe/time/lighting state, screen direction and camera scale. Automatic relays stop after three video-derived generations using the existing asset dependency graph. An explicit manual choice can be acknowledged. A new image keyframe relayed from a compatible scene frame uses that frame alone; canonical references are used when a new composition is needed.

The quote previews bounded action and temporal instructions and warns about incompatible frame pairs, possible camera distortion, short actions in long clips, insufficient dialogue timing and multi-speaker lip sync. Warning IDs for media-specific risks are stored in the quote and checked when the job is submitted. Native audio is opt-in; dialogue TTS resolves the approved saved voice version (or a linked character voice for an unassigned default) and pins the resulting version when the audio is linked. Lip sync requires known source durations and rejects audio longer than the video beyond a 100 ms container-duration tolerance. Native audio, speech attribution, and spatial/physical realism require review of the generated clip.

Visual Consistency Review samples non-mock, selected videos locally at 4 fps and reports advisory signals for frozen endings, abrupt ending changes and lighting shifts. These low-resolution statistics cannot establish identity, anatomy, prop contact or lip-sync accuracy. Mock video and unavailable sampling are labeled independently; optional external vision processing remains consent-gated.

### Long-Form Filmmaking Anti-Slop Pipeline (Phases 1–3)
- **Asset-First & Style Chain**: `masterSheet` defaults to a **3-Panel Headless-Body** neutral `#808080` layout (Hi-Res Face Close-Up + Headless Front Body + Headless Back Body) with optional toggle to `classic_turnaround`, plus `organicRealism` anti-uncanny directives. Setting `universes.creativeConfig.masterStyleAssetId` propagates the universe's Master Style Anchor across new character, supporting-lineup, and location quotes.
- **One-Pass Base-Layer Edit Guard**: `inspectAssetEditLineage()` traverses `stored_images.parent_asset_id` so stacked edits (`depth >= 2`) emit a `multiPassDegradation` warning and guide creators back to single-pass branching from the `depth=0` base layer.
- **Location Golden 3 Rules & Pre-Prod Testing**: Locations track `spatialAnchor`, `motivatedLightSource`, `perspectiveMode` (`three_quarter` default), and `environmentState` (`base`/`damaged`/`night`/`weather_shift`), support two-stage Gray-Clay -> Texture Swatch generation, Localized Mask Inpainting (`image-nano-banana-3` default / `image-wan-pro` alt), and 720p Pre-Production Consistency Smoke Tests (`video-preview-4s`, 29 cr).
- **Model-Specific Prompt Skills & Camera Blocking**: `modules/ai/model-prompt-skills.ts` adapts briefs into native model grammar (`z_image`, `wan_image`, `qwen_image`, `nano_banana`, `happywan`, `wan_video`, `veo`, `gemini_omni`) including micro-beats (`Contact -> Draw -> Release`), 2-Second Contact Shot spatial openers, and Flashback Visual Cues (`strip_bg`, `charcoal_shift`, `monochrome`). Prompt expansion routes via Alibaba `llm-qwen-flash` with rate limits, monthly LLM quota, and spend reservation. Creators can combine zero-credit 2D Top-Down Spatial Maps, Three.js Pure Gray-Box (`#808080`) 3D Previs clips (passed natively via HappyWan video references), and Vertex AI Gemini 3.5 Flash-Lite Sketch-to-Shots translation (Starter+, rate-limited, raw sketches never enter video models).
- **Bottom-Up 3-Tier Slop QA, Rule of 2+ Props & Script Supervisor**: Visual consistency reports include `slopAudit` evaluating Tier 1 Integrity -> Tier 2 Logic -> Tier 3 Cinema with a `fixFirstSummary`. Storyboard exposes the Visual Script Supervisor Board (`GET /api/v1/stories/:id/script-supervisor`) and `auditRuleOfTwoProps()` warnings for recurring props missing approved sheets.
- **Persona Vibe Voice Design (No Raw Cloning)**: Characters generate and bind voices via ElevenLabs `/v1/text-to-voice/design` directly from persona/vibe descriptions; raw 15s instant voice cloning is intentionally excluded.
- **Multi-Take Intercutting & Auto-Chunk Relay**: Shots support parallel seeded Multi-Take batches (2–3×) and 1-click Auto-Chunking across model duration limits with automatic 0-credit Last-Frame chaining in the worker.

## Dodo content safety and restricted media

Production AI calls require `DODO_MODERATION_MODE=live`, live payment activation, and explicit owner approval. Dodo screens prompts and selected images or sampled video frames before provider requests; visual and text results are screened before delivery. Flag, deny, invalid, mock-live, or unavailable verdicts block processing. Dodo does not inspect raw audio, so use moderated text and approved synthetic voice profiles; live Voice Changer, Dubbing and Lip Sync remain locked by `DODO_RESTRICTED_MEDIA_APPROVED=false` pending written Dodo approval. These operations require direct synthetic assets generated in Kisalora with server-recorded policy provenance; imported media and arbitrary voice IDs are rejected. Moderation version and synthetic provenance are recorded without storing moderation prompt copies or media. Test mode is opt-in for free isolated checks; normal mocks use local deterministic screening.

## Dynamic AI Provider Kill-Switch & Cross-Provider Continuity

Each AI provider (`vertex`, `alibaba`, `elevenlabs`) can be enabled or disabled independently from Admin → AI Providers (`ai_provider_configs.enabled`) without modifying per-model toggles in `generation_model_catalog`.

- **Uniform Enforcement (`mock` & `live`)**: Disabling a provider filters all of its models out of `listModels`, `/api/v1/ai/models`, `/api/v1/generation/status`, Smart Auto, and Studio pickers in both `mock` and `live` modes, and rejects new quotes, jobs, direct LLM calls, voice design/binding, and auto-caption requests targeting that provider with `503 PROVIDER_DISABLED`.
- **Non-Destructive Recovery**: Individual `generation_model_catalog.enabled` flags are preserved while a provider is off, and admin connection tests (`POST /api/v1/admin/ai-providers/:provider/test`) remain usable while a provider is disabled so admins can verify recovery before re-enabling.
- **Explorer Video Fallback**: When Google Vertex AI is disabled while Alibaba Cloud Model Studio is enabled, plans entitled to `video-preview-4s` (such as Explorer) dynamically receive `video-happywan-draft` inheriting the `video-preview-4s` monthly cap (and welcome credit allowance for `video-happywan-draft`) with zero database migrations.
- **Cross-Provider Pipeline Fallbacks**:
  - Draft Motion Preview, Pre-Prod Consistency Smoke Test, Character Video ID, Multi-Take, and Auto-Chunk dynamically select the highest-priority enabled video model allowed by the user's plan.
  - Localized Mask Inpainting dynamically selects enabled mask-inpaint models (`image-nano-banana-3` on Vertex or `image-wan-pro` on Alibaba).
  - Prompt Expansion, Storyboard Sketch-to-Shots, and Visual Consistency Vision QA automatically route across enabled LLM providers (`vertex` ↔ `alibaba`); Visual Consistency falls back to deterministic `sharp_heuristic` if all LLM providers are disabled.
  - Support Chat automatically fails over to the cheapest enabled LLM model on any remaining active provider, degrading to deterministic `rag_only` only when all LLM providers are disabled.
- **Worker In-Flight Safety**: Unsubmitted jobs (`providerRequestId` is null) targeting a disabled provider fail immediately on attempt 1 with `PROVIDER_DISABLED` and release reserved credits without retrying or entering `RECONCILIATION`. Already-submitted async jobs (`providerRequestId` present) finish polling safely via the `allowDisabled` auth override so in-flight paid work is never orphaned.
