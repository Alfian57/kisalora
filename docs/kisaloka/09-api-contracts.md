# API Contracts (v1)

Base /api/v1, JSON except multipart upload, private streaming/download and signed provider webhooks. Session cookies via Better Auth same-origin. Server components may call services directly; do not expose unnecessary endpoints. User / locale inferred from authenticated context, no client owner ID. API fields English stable identifiers; localized display messages in UI via codes. Standard ISO8601 UTC; UUID; integer credits/bytes; price numeric cents and currency, never floating monetary balances.

## Response and status
Success 200/201/202:
```json
{"data":{"id":"uuid","status":"QUEUED"},"meta":{"requestId":"uuid"}}
```
List:
```json
{"data":[],"meta":{"nextCursor":null,"hasMore":false,"requestId":"uuid"}}
```
Error:
```json
{"error":{"code":"INSUFFICIENT_CREDITS","messageKey":"errors.insufficientCredits","details":{"required":50,"available":30}},"meta":{"requestId":"uuid"}}
```
400 malformed/invalid; 401 unauthenticated; 403 unauthorized/plan restricted (or 404 for cross-owner object to avoid enumeration); 404 scoped not found; 409 revision/idempotency/state conflict; 413 payload too large; 415 unsupported media; 422 domain validation; 429 rate/job limit with Retry-After when appropriate; 503 budget/maintenance/storage unavailable. Code examples VALIDATION_ERROR, PLAN_LIMIT_REACHED, STORAGE_QUOTA_EXCEEDED, MODEL_DISABLED, QUOTE_EXPIRED, CONTINUITY_WARNING, GENERATION_FAILED, PROVIDER_UNAVAILABLE. Don't return SQL/stack/secret.
Pagination cursor + limit default 20 max 100; filters validated and scoped; stable sorting, capped query complexity. No sensitive fields.

## Routes (representative, implement in roadmap order)
| Method | Endpoint | Purpose |
|---|---|---|
| POST | /auth/email-verification/verify | verify `{otp}` from the pending cookie, establish a session, and return `{destination}` |
| POST | /auth/email-verification/resend | issue a replacement for the pending account and return `{retryAt}` in Unix milliseconds |
| GET | /me | safe profile, locale, role, plan summary |
| PATCH | /me | display name / locale |
| POST | /me/password | verify the current password, rotate it, revoke other sessions, and clear any required seed-password rotation |
| GET,POST | /universes | scoped list / create (supports built-in `template` or `templateId` for personal/published global templates) |
| GET,POST | /templates | list personal + published global templates / save an owned universe as a personal template |
| PATCH,DELETE | /templates/:id | update personal template metadata (with revision) / delete personal template and its private storage |
| GET,POST | /admin/templates | admin list global templates / create global template (from project snapshot or custom starter, audited) |
| PATCH,DELETE | /admin/templates/:id | admin update metadata or publish state / delete global template (audited) |
| GET,PATCH,DELETE | /universes/:id | read/update (including `creativeConfig` creative customization JSON)/soft-delete |
| GET | /universes/:id/search?q= | scoped quick-jump search across characters, places, world records, stories, scenes, and assets |
| GET,POST | /universes/:id/collaborators | owner reads roster or issues an email-bound Editor/Reviewer invitation link |
| DELETE | /universes/:id/collaborators/:memberId | owner removes project access |
| DELETE | /universes/:id/collaborators/invitations/:invitationId | owner revokes a pending invite |
| POST | /invitations/accept | verified account accepts a one-time invitation using `{token}` |
| POST | /universes/:id/archive or /restore | state change |
| GET,POST | /universes/:id/styles | visual style versions |
| GET,POST | /universes/:id/characters | list/create |
| PATCH | /characters/:id/persona | update detailed character persona with optimistic revision (editable anytime) |
| GET,POST | /universes/:id/relationships | list/create character relationships in a universe |
| PATCH,DELETE | /universes/:id/relationships/:relationshipId | update (with revision) or delete a character relationship |
| PATCH | /universes/:id/relationships/layout | persist character node (x, y) coordinates on the relationship graph |
| GET,PATCH,DELETE | /characters/:id | character metadata (scope via universe) |
| GET,POST | /characters/:id/versions | draft/approved versions |
| POST | /character-versions/:id/approve | approve explicit version |
| GET,POST | /characters/:id/appearances | mutable version |
| GET,POST | /character-versions/:id/references | attach refs |
| POST | /references/:id/approve | approve reference |
| GET,POST | /universes/:id/locations | list/create |
| PATCH | /locations/:id/profile | update detailed place profile and linked characters/episodes (editable anytime with optimistic revision) |
| GET,POST | /universes/:id/place-connections | list/create connections between places in a universe |
| PATCH,DELETE | /universes/:id/place-connections/:connectionId | update (with revision) or delete a place connection |
| PATCH | /universes/:id/place-connections/layout | persist place node (x, y) coordinates on the place map |
| PATCH | /world-records/:id/profile | update tailored deep detail profile for any world record kind (editable anytime with optimistic revision) |
| POST | /location-versions/:id/approve | approve explicit version |
| GET,PATCH,DELETE | /locations/:id | read/update |
| GET,POST | /locations/:id/versions | version + refs |
| GET,POST | /universes/:id/props | reusable props |
| GET,POST | /universes/:id/world-rules | lore |
| GET,POST | /universes/:id/assets | list/manual metadata creation |
| POST | /universes/:id/uploads | streaming multipart upload |
| GET,PATCH,DELETE | /assets/:id | asset details/metadata/archive |
| GET,POST | /assets/:id/versions | version list/new file ref |
| GET | /assets/:id/content | authorized active original |
| GET | /asset-versions/:id/content | authorized immutable content (/download option) |
| POST | /asset-versions/:id/approve | active approved version |
| GET,POST | /universes/:id/stories | list/create |
| GET,PATCH,DELETE | /stories/:id | revision-aware story |
| GET,POST | /stories/:id/scenes | list/create scene |
| PATCH,DELETE | /scenes/:id | scene state/location/cast |
| POST | /stories/:id/scenes/reorder | ordered IDs + revision |
| GET,POST | /scenes/:id/shots | list/create |
| PATCH,DELETE | /shots/:id | action/camera/ref state |
| POST | /scenes/:id/shots/reorder | ordered IDs + revision |
| POST | /scenes/:id/continuity/check | current check result |
| POST | /continuity-checks/:id/acknowledge | acknowledge current warning |
| GET,POST | /universes/:id/voice-profiles | licensed voice selection |
| GET,POST | /scenes/:id/dialogues | dialogue list/create |
| PATCH,DELETE | /dialogues/:id | edit/reorder line |
| POST | /character-versions/:id/looks/sheet | generate 1-image 2K Character Lookbook Sheet (2–4 alternate looks) + 0-cr Sharp slice |
| POST | /scenes/:id/preview-sheet | generate 1-image 2K Storyboard Contact Sheet (up to 6 shots) + 0-cr Sharp slice into `previewPictureId` |
| POST | /scenes/:id/dialogue-batch | batch all spoken lines of a scene into 1 ElevenLabs `audio-dialogue` job |
| POST | /shots/:id/draft-preview | generate 720p 4s Draft Motion Preview (`video-preview-4s`, 29 cr) or promote preview to final (0 cr) |
| POST | /universes/:id/props-sheet | generate 1-image 2K World Props Consolidated Sheet (2–8 props) + 0-cr Sharp slice |
| GET | /ai/models | enabled allowed models & capability/credit rules, no keys |
| POST | /generation/quote | exact server quote + warnings |
| POST | /generation/jobs | reserve, enqueue, 202 |
| GET | /generation/jobs | scoped status list |
| GET | /generation/jobs/:id | current status, output IDs, pending credits |
| POST | /generation/jobs/:id/cancel | request cancellation, 202 |
| POST | /render/jobs | paid plan render async |
| GET | /render/jobs/:id | render status/output |
| POST | /universes/:id/exports | JSON/prompt pack async if large |
| GET | /exports/:id | job status, authorized download |
| GET | /plans | versioned public price/feature comparison |
| GET | /billing/usage | plan, cycle, current and reserved credits, project/storage/render usage |
| GET | /billing/ledger | paginated safe credit history |
| POST | /billing/checkout | provider-confirmed plan/pack SKU, 201 safe checkout URL/client token |
| POST | /billing/portal | provider customer portal verified scope |
| POST | /billing/change-plan | confirm/schedule provider change, no local unlock |
| POST | /billing/cancel | schedule cancel |
| POST | /account/export | request account data export |
| POST | /account/delete | reauthentication/confirm, async |
| GET | /admin/overview | privileged budget/queue/storage summary |
| GET | /admin/accounts?q=:term | admin-only user lookup with plan and credit balances |
| POST | /admin/accounts/search | global search suggestions by account name or email |
| POST | /admin/accounts/directory | paginated account directory and name or email search |
| GET | /admin/accounts/:id/ledger | recent safe credit ledger entries for the active payment mode |
| POST | /admin/accounts/:id/credits | append an audited manual credit grant with required reason and confirmation |
| GET,POST | /admin/plans | list versions or create a draft with validated limits and price |
| POST | /admin/plans/:id/product | verify and map the exact Dodo product for the active payment mode |
| POST | /admin/plans/:id/activate | activate a verified version for new checkout requests |
| GET | /admin/models | admin-only versioned generation settings |
| PATCH | /admin/models/:code | publish an enabled/credit-cost model version + audit |
| POST | /admin/models/sync | rate-limited multi-provider catalog sync (40 models) + audit |
| GET,POST | /admin/reauth | check or verify admin password step-up re-auth (15-min HTTP-only cookie) |
| POST | /admin/accounts/:id/ban | `{action:"ban",reason,durationDays:number\|null}` or `{action:"unban",banId,reason}`. Returns the current ban or null and requires step-up |
| GET | /admin/accounts/appeals?page=&limit= | paginated appeal queue, active pending appeals first |
| PATCH | /admin/accounts/appeals/:appealId | `{decision:"accepted"\|"rejected",note}`. Accepting atomically lifts the active ban and requires step-up |
| GET,PATCH | /admin/accounts/registration-policy | `{blockDisposableEmails:boolean,allowedDomains:string[]}`. PATCH requires step-up |
| GET,POST | /account/ban-appeal | authenticated verified customer, including banned customers. GET returns the current or latest ban and appeal. POST `{banId,message}` creates one appeal for active own ban |
| GET | /admin/ai-providers | 4-provider status, dynamic allowlisted config, masked credentials & USD spend summary |
| GET | /admin/ai-providers/logs | paginated AI provider usage & latency logs (`provider`, `providerMode`, `category`, `status`, `range`, `q`, `page`, `limit`) with avg/P95 latency, success rate, live cost & failover metrics; supports `format=csv` formula-safe export |
| PATCH | /admin/ai-providers/:provider | step-up protected dynamic provider config, region/workspace/authMode & budget caps + audit |
| POST | /admin/ai-providers/:provider/test-connection | free read-only provider connection & auth check + audit |
| GET,POST | /admin/ai-providers/:provider/keys | list masked keys or add encrypted API key / Vertex SA/WIF JSON (step-up protected) + audit |
| PATCH,DELETE | /admin/ai-providers/:provider/keys/:keyId | rotate, prioritize, toggle, clear cooldown, or delete encrypted credential (step-up protected) + audit |
| POST | /admin/ai-providers/:provider/keys/:keyId/check | on-demand per-key credit/health verification + audit |
| PATCH | /admin/billing-reviews/:id | reconcile a payment exception, optionally granting audited compensation |
| GET,PATCH | /admin/portfolio | read the moderation queue and record an audited decision |

Auth handler /api/auth/[...all] managed by Better Auth; only safe configured callbacks. Webhooks `/api/webhooks/elevenlabs` and `/api/webhooks/payment`: raw body bounded, verify HMAC-SHA256 signatures/replay rules as documented, durable insert/inbox, idempotent processing; no user cookie requirement on signed integrations. Health /healthz and /readyz minimal safe outputs; do not leak config.

`POST /api/v1/me/password` accepts `{currentPassword,newPassword}` from a verified same-origin session. New passwords must be 12–128 characters; a successful change revokes other sessions and clears the forced-rotation flag. Password reset also clears that flag. This endpoint remains available while other authenticated APIs are gated.

Both email-verification operations require a same-origin request and a 30-minute pending cookie created after registration or a correct unverified password sign-in. Email and destination come from server-owned state. Resend returns `429` and `Retry-After` during the 120-second cooldown or when the rolling limits of five per account and 20 per trusted client IP in an hour are reached. Invalid or expired codes return `400`. A missing or expired pending cookie returns `401`. An SMTP submission failure while resending returns `503` with `Retry-After`. Previously sent email-verification links have been retired. Password-reset links keep their existing API contract.

The current manual studio accepts a single multipart `file` per upload. It stores JPEG, PNG, and WebP originals as immutable images. The initial logical asset and its single immutable version share an ID. `GET /assets/:id/content?download` serves the original as an attachment. Storyboard project exports return JSON with `schemaVersion`, project structure, reference metadata, and per-shot prompts. Download the originals separately.

The active generation catalog exposes 40 models across ElevenLabs Creator (audio + lip-sync), Google Vertex AI (Nano Banana image, Veo 3.1 / Gemini Omni video, Gemini LLM/Vision), Alibaba Cloud Model Studio (Z-Image, Wan 2.7, Qwen-Image, HappyWan, Qwen LLM), and opt-in NexaBot (`nexabot`, disabled by default — NexaVids 2.0 / Muse 2 image & video, Omni Flash 1.2, Nexa LLM, Voice, SFX, Music). `providerProcessingAccepted: true` is required when live AI mode (`AI_PROVIDER_MODE=live` / `AI_LLM_PROVIDER_MODE=live`) is enabled. Mock and live results share the persistent job status contract: `QUEUED`, `PROCESSING`, `SAVING`, `COMPLETED`, `FAILED`, `CANCELLED`, or `RECONCILIATION`. Mock files are local outputs and are marked as mock media.

`POST /billing/checkout` accepts a server-known subscription tier or top-up code and an `Idempotency-Key`. In mock mode, `GET /billing/checkout/:id` reads the owner's intent; `POST /billing/checkout/:id/simulate` accepts `confirm`, `cancel`, or `refund`; and `/billing/simulate-renewal` applies a simulated renewal once the stored period ends. In Dodo Test or Live mode, checkout creates a hosted Dodo session after retrieving and validating the configured product and price. Only a verified payment webhook settles credits; the return URL does not. Test mode is allowed in development/staging; live mode is accepted only by a built production deployment configured for production. The UI labels test transactions and hides mock confirmation/refund controls for Dodo intents.

The Dodo adapter processes successful payments, refunds, disputes, plan changes, and cancellations. Subscription changes and cancellations have not yet been verified against an approved Dodo sandbox, and the customer portal is not implemented. Live release still requires external subscription lifecycle verification, merchant approval, and real webhook delivery.

Global account suggestions accept a same-origin JSON request with `q` (2–120 characters after trimming). `POST /api/v1/admin/accounts/search` returns up to six case-insensitive matches in `data`, each with `id`, `name`, and `email`. It is a read-only operation. Query text stays in the request body and the response uses `Cache-Control: private, no-store`. A selected account opens its Admin detail by UUID, with the usual authorization before the server reads its details.

The account directory accepts a same-origin JSON object with optional `q` (2–120 characters after trimming), `status` (`all`, `active`, `banned`, `deleted`), a `page` number or `cursor` account UUID, and `limit` (1–100, default 20). Results contain `id`, `name`, `email`, `emailVerified`, `role`, `plan`, `avatarUrl`, `createdAt`, `deletedAt`, `banId`, and `banExpiresAt` in `data`. Pagination includes `nextCursor`, `hasMore`, `total`, `page`, `totalPages`, and `limit`. Accounts sort by descending creation time and ID. Keyword matching is case-insensitive and treats wildcard characters as text. A cursor whose row is absent or excluded by the active search returns an empty page. The endpoint is private, read-only, and admin-only. Directory search text is submitted in the request body.

Admin routes require an authenticated admin role. Regular Studio routes redirect admins to the localized admin dashboard, and regular `/api/v1` account authorization rejects admin sessions. `/admin/overview` summarizes accepted events and verified webhook processing failures; a failure is recorded only after signature validation and stores the provider event ID, mode, safe error code, attempt count and timestamp, never the raw body. Plan versions retain every entitlement field and subscriptions remain linked to their original plan row. In Dodo Test or Live mode, a draft paid version cannot activate until its Dodo product is retrieved and verified against that version's exact monthly USD price; activation checks the product again. Product mappings are immutable per plan version and payment mode. Existing v1 plans retain their configured environment product mapping for current subscriptions.

Manual adjustment requests require `{ "requestId": "uuid", "credits": 25, "reason": "…", "confirm": true }`; retries with changed details conflict. Billing review decisions require a note. Choosing `credited` also requires a positive `credits` amount, a request ID, and confirmation; the credit grant, resolution, and actor audit are written in one transaction. Review rows are keyed by provider payment ID so multiple unresolved payments for one account stay visible. Conflicting concurrent moderation decisions return `409 MODERATION_CONFLICT`.

### Public portfolio endpoints
- `GET/PATCH /api/v1/portfolio/profile` reads or saves the signed-in creator's opt-in profile. Public slugs are unique and never expose account email.
- `POST/DELETE /api/v1/universes/:id/portfolio` creates/updates or hides a text-only preview for an owned universe. Publication is rejected while the creator profile is private.
- `POST /api/v1/creators/:slug/comments` stores an authenticated comment as pending moderation; `POST /api/v1/creators/:slug/reports` stores one authenticated report per profile and reporter.
- `GET/PATCH /api/v1/admin/portfolio` is admin-only and returns pending comments/reports with no reporter email or private project data. Public pages include only public profiles, published preview text, and approved comments. The preview strings are rendered as text, not HTML or Markdown.

### Project collaboration
- Invitations are scoped to the authenticated owner's universe, a normalized recipient email, and the selected `editor` or `reviewer` role. Creation returns one link; only its digest is persisted. Links expire after seven days and can be revoked before acceptance.
- Acceptance requires a verified session whose normalized email matches the invitation. The response returns the project ID and assigned role. Owner-only list operations return member names/roles and pending recipient email/role/expiry; they never return token hashes.
- Server authorization permits editors to change creative content and reviewers to read project content. Upload, generation, rendering, billing, project lifecycle, and collaborator management stay owner-only. Cross-project IDs return 404.

### Dialogue endpoints
- `GET/POST /api/v1/stories/:id/dialogue` lists or creates a dialogue line for an owned story. `PATCH/DELETE /api/v1/dialogue/:id` uses ownership checks; edits include the line revision and return a conflict when stale.
- Dialogue payloads contain a shot ID, speaker, text, canonical spoken language, voice profile code/version, and start/end milliseconds. Both times must fit within the referenced shot and the shot must belong to the story. Storyboard and project JSON include these records.

## Generation quote request sample
```json
{
  "universeId":"uuid",
  "shotId":"uuid",
  "modelCode":"video-5s",
  "kind":"video",
  "parameters":{"prompt":"Slow camera push-in"},
  "referenceVersionIds":["uuid"]
}
```
Response: quote ID, expiresAt, model/ruleVersion, creditAmount 30, estimatedStorageBytes, availableCredits, canGenerate, required warnings/ack IDs, validated parameters preview. The client never sets provider endpoint/cost/owner. Quote expiry proposed 5 minutes; revalidate price/rules at acceptance; if changed return new quote required instead of surprise charge.

POST /generation/jobs with Idempotency-Key header (unique per operation) and body {quoteId, acknowledgedWarningIds}. Return 202 {jobId,status,creditsReserved,statusUrl}; repeated same key+same normalized payload returns original job, conflicting reuse returns 409. Price/credit/ownership/refs/quotas checked inside transaction. UI poll with jitter/backoff, e.g. initial 2 seconds then up to 10 seconds, stop terminal or unmounted; optional SSE later.

## Upload / render / checkout specifics
- Upload stream to local staging; set content bounds before buffering, check MIME by signature, enforce account reservation and file limits (10). Metadata DTO title/type optional, idempotency on finalization; stream errors clean partial files.
- Render payload references owned immutable asset versions, clips trims in ms, ratios, output resolution, dialogue/subtitles; validate entire timeline and source existence, quote count/duration, reserve slot and storage; never accept arbitrary ffmpeg args/path.
- Billing request only a known server-mapped plan/pack code, no client prices or external customer IDs. Do not mark subscription active or credit purchased based on return URL; wait for verified webhooks.
- Revision-aware PATCH uses revision/If-Match, 409 if stale; user can reload/merge explicitly. Confirm destructive operations in UI, authorize server-side. Every state change has corresponding tests.

## Studio preferences and timeline

- `POST /api/v1/me/project-folders` creates a personal folder with a name. `PATCH` and `DELETE /api/v1/me/project-folders/:id` rename it or release its projects back to the unfiled view.
- `PATCH /api/v1/universes/:id/preferences` stores that user's folder, favorite or resume position. Resume data includes a mode, an episode ID, a playhead in milliseconds and a selected clip ID. The episode must belong to the project. Folders and preferences are personal, including those for shared projects.
- `GET /api/v1/stories/:id/timeline` returns the saved composition and checkpoints. `PUT` takes the prior revision and complete new composition. Stale writes return `409 REVISION_CONFLICT`. Track and asset validation occurs on the server.
- `POST /api/v1/stories/:id/timeline/checkpoints` creates a named checkpoint. `POST /api/v1/stories/:id/timeline/checkpoints/:checkpointId/restore` restores it against a supplied current revision. `DELETE` at the checkpoint resource removes only that checkpoint.
- `POST /api/v1/stories/:id/timeline/auto-caption/quote` — returns server-computed credit estimate (`5 × ceil(durationMs / 60000)`), audio duration, provider mode (`mock` | `fal`), and model code (`audio-whisper`). Strictly requires owner access and a paid plan with `limits.aiAutoCaption = true` (returns `403 PLAN_FEATURE_RESTRICTED` on Explorer).
- `POST /api/v1/stories/:id/timeline/auto-caption` — transcribes timeline audio or a selected audio/video clip into word-timed caption clips on track `C1` (`captionWords` for karaoke/wordPop animations). Enforces `limits.aiAutoCaption = true`, `allowWelcome: false` credit reservation via append-only ledger (committed on success, released on failure), rate limiting, and optional mock mode in development/test.
- `POST /api/v1/render/jobs` accepts `schemaVersion: 2`, `universeId`, `storyId`, `revision`, `range` with `startMs` and `endMs`, and `height` of 720 or 1080. The server snapshots the specified revision and stamps server-derived `watermark = Boolean(effectivePlan.limits.renderWatermark)` (never client-supplied). A retry uses `{ "retryJobId": "…" }` and re-evaluates the owner's current plan limits (including `renderWatermark`, `maxRenderSeconds`, and `maxRenderHeight`) so downgrading never bypasses watermarks. Both requests require an `Idempotency-Key`.
- `GET /api/v1/render/jobs?storyId=:id` filters the owner's render history to an episode. Job reads return job state, output ID, and `watermark` boolean without the composition.


## Additional Implemented Endpoints (AI, Vouchers, Audit, Avatar, Tours, MCP, Support)
- `GET /api/v1/ai/models` — grouped model catalog (`image`, `video`, `llm`, `audio`) filtered and annotated with the caller's plan entitlements and monthly caps.
- `GET/PUT/DELETE /api/v1/character-versions/:id/reference-kit` — manage up to 10 turnaround and body/outfit detail reference slots with creator notes.
- `POST /api/v1/billing/vouchers/preview` — validate and compute server-authoritative discount preview (supports `KISALORA10` forever promo).
- `GET/POST /api/v1/admin/vouchers` & `PATCH /api/v1/admin/vouchers/:id` — admin voucher CRUD with minimum margin guardrail and audit logging.
- `GET /api/v1/admin/audit-logs` — paginated configuration change log (`audit_logs`) with sanitized details.
- `POST/DELETE /api/v1/me/avatar` & `GET /api/v1/users/:id/avatar` — private avatar upload (512px WebP under `STORAGE_ROOT/users/<userId>/avatars/`) and authorized streaming (`X-Accel-Redirect`).
- `PATCH /api/v1/me/tours` — persist guided tour state (`completed`, `skipped`, `reset`) for `studio` and `project` tours.
- `GET/POST /api/v1/me/mcp-tokens` & `DELETE /api/v1/me/mcp-tokens/:id` — personal Bearer token CRUD (`ksl_...`, SHA-256 hashed, scopes `read | write | generate`).
- `POST /api/v1/mcp` — Streamable HTTP JSON-RPC 2.0 MCP server (58 domain tools, 2 resources, and 4 built-in `prompts/list` + `prompts/get` director playbooks; Bearer auth, Origin DNS-rebinding guard, 2 MiB JSON body cap, PG-backed 60 req/min rate limit). Implements a **Bring Your Own Brain (BYOB)** client-driven thinking architecture and full production closure: connected MCP agents use their own client LLM at 0 credits via `get_grounded_creative_context`, `commit_authored_scene` (1–15 shots, 1–30s/shot), `update_scene`, `delete_scene`, `update_location_version`, `delete_shot`, `reorder_shots`, `reorder_scenes`, `run_continuity_audit`, `run_visual_consistency_check` (`sharp_heuristic`), `run_media_preflight`, `inspect_asset_preview` (returns MCP-standard `text` metadata + compact WebP `image` content block for owned images and FFmpeg-sampled video frames at 0 credits), `crop_asset_telephoto` (0-credit Sharp Lanczos3 crop), `approve_asset`, `approve_character_version`, `approve_location_version`, `create_dialogue_line`, and `create_render_job`/`get_render_job`/`list_render_jobs` (`generate` scope for render enqueue); plus production media tools (`queue_asset_outpaint`, `queue_asset_mask_inpaint` supporting `maskRegions` or `maskBase64Png`, `queue_keyframe_variants`, `quote_auto_caption`/`enqueue_auto_caption`/`apply_auto_captions`, `queue_room_tone`, `design_character_voice`/`bind_character_voice`), reserving Kisalora credits strictly for media generation while keeping `quote_scene_blueprint`/`generate_scene_blueprint` as optional server-LLM fallbacks.
- `POST /api/v1/support/chat` — bilingual RAG customer support chatbot strictly allowlisted to public product docs, FAQs, and live public catalog facts; rejects `system`/`tool` roles, enforces PG-backed rate limits, and scrubs secrets/HTML.

## Newly Implemented Platform Endpoints (Waves 2–5)
- `GET/POST /api/v1/me/onboarding` — read/save standalone onboarding goal & locale, and optionally seed sample or create blank starter project.
- `GET/POST /api/v1/account/export` & `POST /api/v1/account/delete` — queue privacy-safe Account Data Export ZIP; self-service account deletion with re-auth, open billing-review check, Dodo cancel scheduling, storage purge, PII anonymization, and purchased-template preservation.
- `GET/POST /api/v1/universes/:id/voice-profiles`, `PATCH/DELETE /api/v1/voice-profiles/:id`, `POST /api/v1/voice-profiles/:id/versions`, `POST /api/v1/voice-profile-versions/:id/approve`, `GET /api/v1/voice-profiles/samples/:voiceCode` (0-credit WAV preview), and `POST /api/v1/dialogue/:id/generate-audio` (202 queued TTS with auto-link).
- `POST /api/v1/universes/:id/exports/jobs`, `GET /api/v1/exports`, `GET /api/v1/exports/:id`, `GET /api/v1/exports/:id/download` — persistent async ZIP export queue & authorized streaming/redirect downloads across `local` or `s3`.
- `POST /api/v1/universes/import-portable` — full portable project ZIP import (zip-slip/zip-bomb guards, Sharp + `ffprobe` validation, disk/storage quota checks, full entity & timeline ID remapping).
- `GET /api/v1/universes/:id/assets/:assetId/provenance` — upstream/downstream `asset_dependencies` lineage.
- `POST /api/v1/admin/generation-jobs/:id/resolve` — admin audited `release` or `recover` action for `RECONCILIATION` AI jobs.
- `POST /api/webhooks/elevenlabs` — ElevenLabs HMAC-SHA256 verified webhook receiver (`elevenlabs-signature`, gated by `ELEVENLABS_WEBHOOK_ENABLED=true`, 5-min replay window, incremental 1 MB cap, DB IP rate limit).
- `GET /api/v1/template-library` (authenticated), `GET/POST /api/v1/template-library/listings`, `PATCH/DELETE /api/v1/template-library/listings/:id`, `POST /api/v1/template-library/listings/:id/unlock`, `GET /api/v1/admin/template-library`, `PATCH /api/v1/admin/template-library/:id` — Creator Template Library browse, publish, moderation, and idempotent free unlock.
- `POST /api/v1/shots/:id/visual-consistency` — deterministic Sharp visual consistency scoring + optional consent/role/plan-gated Google Vertex AI Gemini Vision augmentation.
- `GET/POST /api/v1/teams`, `GET/PATCH/DELETE /api/v1/teams/:id`, `POST /api/v1/teams/:id/invitations`, `POST /api/v1/teams/invitations/accept`, `DELETE /api/v1/teams/:id/members/:memberId`, `PATCH /api/v1/universes/:id/team` — Organization / Team Workspaces CRUD, hashed invitations, seat-cap enforcement, and project linking.

### Audit portability and job filtering

Portable project export jobs expose a preflight on `GET /api/v1/universes/{id}/exports/jobs?preview=portable_pack`, returning included media count, omitted media/references, and a confirmation key. A partial export POST supplies that key as `partialKey`; the worker checks the omissions again before writing its archive. Version 2 manifest imports use the same 95 MB/200-entry limits. The multipart import endpoint accepts `preview=true` and, for a partial archive with omissions, an `acknowledgedArchiveKey` from the preview response. Generation job lists accept an optional `universeId` filter applied before pagination. A private project restore uses `POST /api/v1/universes/{id}/restore?private=true` to unpublish its portfolio preview in the restore transaction.

### Structured generation jobs
- `POST /api/v1/stories/:id/generate-scene/quote` accepts the scene request and returns the quote ID, price, balance and effective shot count.
- `POST /api/v1/stories/:id/generate-scene/preview` and `POST /api/v1/stories/:id/timeline/auto-caption` accept `{ quoteId }` and an `Idempotency-Key`; both return HTTP 202 with a job ID.
- `GET /api/v1/generation/jobs?storyId=...` lists matching jobs; `GET /api/v1/generation/jobs/:id` includes the completed structured result.
- `POST /api/v1/stories/:id/generate-scene/commit` requires `{ jobId, blueprint }`. The originating story and storyboard revision are verified.
- `POST /api/v1/stories/:id/timeline/auto-caption/apply` accepts `{ jobId, revision }`. The timeline service validates the saved revision and applies the persisted caption result.
- Generation quotes accept optional `referenceSelection: "auto" | "manual"`; the quotation returns the actual reference IDs. `GET /api/v1/ai/models?universeId=...` reports the owner's project-specific entitlements.

### Video and dialogue preflight

Generation quotes return continuity and media-specific warnings in the existing `warnings` array. The job submission requires all pending warning IDs from that quote in `acknowledgedWarningIds`. A quote for a saved dialogue also expires when its dialogue revision changes. `POST /api/v1/dialogue/:id/generate-audio` accepts optional `quoteOnly: true` to preview the resolved voice, timing warnings and credit cost; the returned quote can be submitted through the existing generation jobs endpoint. The existing direct generation operation remains available for lines without pending warnings.

Shot production accepts optional `screenDirection` using the existing five screen-direction values, plus optional `cameraAngleMode` (`auto` | `manual`), `cameraAngle`, `cameraMovement`, and `cameraLens`. Scenes likewise accept `cameraAngleMode` and `cameraAngle`. The scene state accepts optional weather and lighting fields, and generated shot blueprints may include screen direction and camera direction. Timeline compositions accept optional `plannedEndMs` to preserve an uncovered storyboard ending. Story continuity audits also return `shotTransitions` with advisory issue codes for adjacent shots. Visual consistency reports may include `videoQuality` with sampling status and advisory issue codes.

## Newly Implemented ElevenLabs v2, Growth & Admin Endpoints
- **ElevenLabs Multi-Key Management**: `GET/POST /api/v1/admin/elevenlabs-keys`, `PATCH/DELETE /api/v1/admin/elevenlabs-keys/:id`, `POST /api/v1/admin/elevenlabs-keys/:id/check-credits` (manual on-demand per-key credit balance lookup via `GET /v1/user/subscription`).
- **Vouchers, Free Plan Vouchers & Claim Logs**: `GET /api/v1/admin/vouchers/logs` (filterable by `voucherId`, `code`, `status`, `search`, plus `format=csv` export); `POST /api/v1/admin/vouchers` & `PATCH /api/v1/admin/vouchers/:id` support `isFreePlanVoucher` and automatic Dodo Discounts API sync.
- **Credit Top-Ups & Bonus Credit Resets**: `GET/POST /api/v1/billing/topups` (all plans including Explorer), `GET/PATCH /api/v1/admin/topups`, `GET/POST /api/v1/admin/credit-resets`, `PATCH/DELETE /api/v1/admin/credit-resets/:id`, `POST /api/v1/admin/credit-resets/:id/run-now`.
- **Admin Analytics & Onboarding Monitoring**: `GET /api/v1/admin/analytics?range=7d|30d|90d|365d|all`, `GET /api/v1/admin/analytics/export?dataset=onboarding|revenue&range=...`, `GET/POST /api/v1/me/onboarding` (persists marketing discovery survey in `user_onboarding_responses`).
- **Smart Auto & Trailer Studio**: `POST /api/v1/universes/:id/smart-auto`, `GET/POST /api/v1/universes/:id/trailer` (Higgsfield-style fast-cut trailer/ad composer).
- **Public Portfolio Opt-In Media & Google OAuth Referrals**: `GET/POST/DELETE /api/v1/universes/:id/portfolio`, `GET/HEAD /api/v1/public/portfolio/:slug/:entrySlug/media/:assetId` (authorized public streaming only for assets explicitly published in a public portfolio entry, `X-Accel-Redirect` in production), `POST /api/v1/referrals/stash` (HMAC-signed cookie preserving referral codes across Google OAuth redirects).

## Long-Form Filmmaking Pipeline Endpoints (Phases 1–3)
- **Model Prompt Skill & Character Video ID**: `POST /api/v1/generation/expand-prompt`, `POST /api/v1/character-versions/:id/video-id`.
- **Script Supervisor & Pre-Prod Consistency Smoke Test**: `GET /api/v1/stories/:id/script-supervisor`, `POST /api/v1/universes/:id/consistency-test`.
- **Smart Collage, Mask Inpainting & Multi-Take/Auto-Chunk**: `POST /api/v1/universes/:id/collage` (0-cr Sharp multi-reference packing), `POST /api/v1/assets/:id/inpaint` (dynamic mask inpainting across enabled `supportsMaskInpaint` models such as `image-nano-banana-3` or `image-wan-pro`), `POST /api/v1/shots/:id/takes-batch` (`mode: "multi_take" | "auto_chunk"`).
- **Persona Voice Design & Automated Post-Production**: `POST /api/v1/characters/:id/design-voice` (`action: "design" | "bind"` via ElevenLabs Voice Design; excludes instant cloning), `POST /api/v1/stories/:id/timeline/color-match` (0-cr reference-frame color transfer or global LUT), `POST /api/v1/stories/:id/timeline/rough-cut` (0-cr 2s contact-shot trim, silence trim, gap closing, BGM ducking, speed ramp).
- **Casting Funnel, Supporting Lineup & Sketch-to-LLM**: `POST /api/v1/universes/:id/casting-funnel` (`mode: "face_funnel" | "supporting_lineup"`), `POST /api/v1/stories/:id/sketch-to-shots`.

## Dynamic AI Provider Availability Contracts
- **Provider Toggle & Diagnostics**: `PATCH /api/v1/admin/ai-providers/:provider` (`enabled: boolean`, step-up reauth required) immediately invalidates provider, model, plan-knowledge, and support-chat caches. `GET /api/v1/admin/ai-providers` returns `models.enabled` (effective active count, `0` when provider disabled), `models.configuredEnabled`, and `models.byKind`. `POST /api/v1/admin/ai-providers/:provider/test` succeeds even while a provider is disabled so recovery can be tested before re-enabling.
- **Model Catalog & Generation Status**: `GET /api/v1/ai/models` and `GET /api/v1/generation/status` omit models from disabled providers in both `mock` and `live` modes and include `enabledProviders`, `disabledProviders`, and `capabilities` flags (`image`, `video`, `audio`, `llm`, `visionLlm`, `maskInpaint`, `lipSync`, `dialogueTts`, `dialogueBatch`, `voiceDesign`, `audioIsolation`, `autoCaption`, `promptExpand`).
- **Admin Model & Support Chat Endpoints**: `GET /api/v1/admin/models` includes `providerEnabled` and `effectiveEnabled` per model. `GET /api/v1/admin/support-chat` includes `effectiveRuntime` (`mode`, `modelCode`, `provider`, `fallbackFromModelCode`, `fallbackReason`); `PATCH /api/v1/admin/support-chat` returns `400 PROVIDER_DISABLED` when selecting a model whose provider is disabled.
- **Disabled Provider Error Contract**: Direct quotes, job submissions, prompt expansion, sketch-to-shots, voice design/binding, dialogue TTS, and auto-caption execution targeting a disabled provider return `503` with `error.code = "PROVIDER_DISABLED"`. `POST /api/v1/stories/:id/timeline/auto-caption/quote` returns `200` with `{ allowed: false, reason: "provider_disabled" }` when ElevenLabs is disabled.
