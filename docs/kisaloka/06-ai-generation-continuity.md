# AI Generation, Provider Abstraction & Continuity

## Generation provider abstraction
Initial candidate fal.ai via @fal-ai/client; use a single server-side integration for image, video and ElevenLabs TTS for MVP. Keep adapters so direct ElevenLabs or other approved providers can be introduced without rewriting product modules. Model IDs/routes and availability are configuration, not hard-coded UI. Before activating an endpoint validate provider docs, terms/commercial usage, moderation, limits, output type, actual pricing and retention. Default mock adapter in development/test.

### Implemented provider slice
The server/worker adapter maps all 24 image, video, LLM, and voice/audio models from `generation_model_catalog` (registry + DB override + live Fal OpenAPI/Pricing sync via `POST /api/v1/admin/models/sync`). Image models include Flux Schnell (`image-draft`), Nano Banana / Nano Banana 2 Edit (`image-reference`, `image-premium`), and GPT Image 1.5 Mini/Standard (`image-gpt-mini`, `image-gpt-1-5`, routing `/edit` automatically when reference images are attached). Video models include Seedance 1.0 Lite/Pro (`video-seedance-lite-5s`, `video-seedance-pro-5s`), Kling 2.5 Turbo / v3 Standard (`video-5s`, `video-10s`, `video-premium-5s`, `video-premium-10s`), live-verified **Veo 3.1 Fast** (`video-veo-fast-8s` → `fal-ai/veo3.1/fast/image-to-video`, `4s|6s|8s`, `200 cr` silent / `300 cr` native audio), live-verified **LatentSync Lip Sync** (`video-lipsync` → `fal-ai/latentsync`, `video_url` + `audio_url`, `50 cr`, with deterministic mock muxing in mock mode), and OmniHuman (`video-omni-5s` with `audio_url`). Direct LLM providers support `GOOGLE_AI_API_KEY` (or `GEMINI_API_KEY`), `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `DEEPSEEK_API_KEY`, and `OPENROUTER_API_KEY`.

**AI Pipeline Hardening (Implemented):**
- **SSRF & Redirect Guard (`lib/net/ssrf.ts`)**: All Fal output downloads and JWKS fetches enforce `assertSafePublicHttpsUrl` (HTTPS-only, allowlisted hostnames, DNS lookup blocking loopback/private/link-local/CGNAT/ULA/IPv4-mapped IPv6/cloud metadata, and `redirect: "error"`).
- **Fal Queue Cancel & ED25519 Webhooks**: Cancelling a submitted Fal job calls `cancelFalGeneration` (`client.queue.cancel`). When `FAL_WEBHOOK_ENABLED=true`, `POST /api/webhooks/fal` verifies Fal's ED25519 signatures against cached JWKS (`5 min` replay window, incremental `1 MB` body cap, IP rate limit) and accelerates outbox pickup while polling remains as fallback.
- **Admin `RECONCILIATION` Job Resolution**: `POST /api/v1/admin/generation-jobs/:id/resolve` lets admins auditedly `release` stuck reservations or `recover` provider results directly from Admin Overview.
- **Asset Lineage Provenance (`asset_dependencies`)**: Generation outputs, zero-credit FFmpeg tail-frame extractions (`video_to_tail_frame`), and MP4 renders (`clip_to_render`) persist immutable provenance edges surfaced in the Asset Library inspector.
- **Visual AI Consistency Analysis (`modules/story/visual-consistency.ts`)**: Evaluates active shot visuals (`production.pictureId` or tail frame) against approved character/location references using deterministic Sharp palette/luminance/aspect analysis (`mock` / `sharp_heuristic`), with optional live OpenRouter Vision augmentation strictly gated by explicit `providerProcessingAccepted: true`, `owner|editor` role, and `limits.advancedContinuity`.

Dynamic duration capabilities (`durationSpec` enum or range + `endFrameParam` + `creditsPerSecond`) are synced from Fal's OpenAPI 3.0 schemas (`GET /v1/models?expand=openapi-3.0`) and Pricing API (`GET /v1/models/pricing`), with price-drift alerts (`ok`, `warning`, `exceeded`) against the `$0.0042/cr` margin ceiling and multi-beat auto-split advisories when a shot's target duration exceeds a model's max single-clip duration. Approved reference images are uploaded to fal storage with a one-day expiry; output URLs are downloaded into the active private storage backend (`local` or `s3`) and never sent to the browser. The worker persists the fal request ID before polling and tags submissions with the Kisalora job ID. If submission outcome is uncertain before an ID is stored, it holds the credit reservation in `RECONCILIATION` rather than submitting twice.

### Continuity & Asset Quality Engine (Implemented)
- **Single-Pass Prompt Compiler (`kisalora-harness-v4`)**: Token-priority ordering guarantees Shot Action, Continuity Relay, and Negative Anti-Drift constraints are never truncated at model character limits, with automatic anti-drift fallback clauses when `supportsNegativePrompt: false`.
- **Chronological Zero-Leakage RAG**: Context retrieval accepts `sceneId`/`shotId` to pull only preceding scenes, `locationConnections` route notes, story narrative excerpt, and short character names (`>= 2` chars).
- **Automatic Last-Frame Relay (Zero-Credit)**: On every completed video job, the worker extracts the final frame via FFmpeg (`modules/generation/frame-extractor.ts`), persists it into private storage, and records the derived asset lineage. Selecting an approved video take updates `shots.tail_frame_asset_id`. Storyboard generation exposes one-click "Relay Previous Shot Last Frame" and compatible Start→End Frame interpolation (`endReferenceId` / `tail_image_url`), while Sequencer assembly holds the tail for at most 500 ms and marks any remaining footage gap.
- **6-Axis Scene Continuity Bridge Director (`modules/story/continuity-bridge.ts`)**: Evaluates spatial jumps (e.g., exterior bridge → interior room teleportation), temporal/lighting drift, wardrobe/prop mismatches, momentum whiplash, camera-axis/180° reversals, and visual anchor readiness. Exposes `GET /api/v1/stories/[id]/continuity-audit` and `POST /api/v1/scenes/[id]/bridge-shot` for one-click **Insert Bridge Shot**, **Auto-Weave Arrival**, and **Cut Grammar** (`j-cut`, `l-cut`, `dissolve`, `match-cut`, `time-skip`, `fade`, `continuous`) that flow straight into Sequencer assembly (including J-Cut audio pre-lap, 80ms audio fades, scene markers, and transition-safe FFmpeg chunk splits).
- **Angle-Aware Auto-Reference Casting & Anchor-First Reference Kits**: `modules/ai/reference-caster.ts` scores character turnaround slots (`front`, `back`, `sideLeft`, `sideRight`, `threeQuarter`, `faceDetail`, `pose`) against shot camera/action keywords, while Reference Kit queues `front` first when no approved anchor exists so remaining turnaround angles lock to the same character identity.

The local adapter has deterministic mock images, a tonal mock audio file, and an MP4 built from an approved still image. Those media are explicitly marked mock; mock speech is not synthesized speech. The provider models and current credit amounts are implementation candidates, not verified commercial pricing. No provider call has been made: account access, acceptable-use approval, spend limits, retention settings, and actual generated output still require owner/provider validation. Fal processing consent is required in the UI before the prompt and selected reference are sent.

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
- Model candidates: fal-ai/flux/schnell, fal-ai/nano-banana/edit, fal-ai/nano-banana-2/edit, fal-ai/kling-video/v2.5-turbo/standard/image-to-video, fal-ai/kling-video/v3/standard/image-to-video, fal-ai/elevenlabs/tts/multilingual-v2. Verify identifiers at build time. Do not silently substitute more expensive models or use unsupported options.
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

The quote previews bounded action and temporal instructions and warns about incompatible frame pairs, possible camera distortion, short actions in long clips, insufficient dialogue timing and multi-speaker lip sync. Warning IDs for media-specific risks are stored in the quote and checked when the job is submitted. Native audio is opt-in; dialogue TTS resolves the approved saved voice version (or a linked character voice for an unassigned default) and pins the resulting version when the audio is linked. Lip sync requires known source durations and rejects audio longer than the video beyond a 100 ms container-duration tolerance. OmniHuman avatar generation requires a source audio file, as specified in the [provider API](https://fal.ai/models/bytedance/omnihuman/v2/api). Kisalora limits this workflow to approved 4–15 second audio and quotes the effective audio duration; the storyboard model picker exposes it when such audio exists. Native audio, speech attribution, and spatial/physical realism require review of the generated clip.

Visual Consistency Review samples non-mock, selected videos locally at 4 fps and reports advisory signals for frozen endings, abrupt ending changes and lighting shifts. These low-resolution statistics cannot establish identity, anatomy, prop contact or lip-sync accuracy. Mock video and unavailable sampling are labeled independently; optional external vision processing remains consent-gated.
