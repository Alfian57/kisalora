# Database Schema Specification

PostgreSQL + Drizzle. This is a conceptual schema for implementation, not final SQL. Migration files in repository become source of truth after owner review. Use UUID primary keys (server-generated), timestamptz UTC, created_at/updated_at, deleted_at when soft delete, immutable records where indicated. Money integer cents (USD) or integer micro-USD for API accounting with explicit currency; credits integer; bytes bigint; duration integer milliseconds. Do not use floats for balances/money. Avoid storing user files as BYTEA.

## Core tables
| Table | Key columns / relationships |
|---|---|
| users | id, email unique normalized, name, locale, role user/admin, verification, `must_change_password`, auth-maintained fields |
| sessions, accounts, verifications | Better Auth schema as required; use its migration strategy, don't duplicate passwords/sessions |
| `account_bans` | Customer ID, actor, user-visible reason, start and optional expiry, lift timestamp, actor and reason. A partial unique index enforces one unlifted ban per user. Expiry is checked against current time. |
| `account_ban_appeals` | One appeal per ban, message, pending/accepted/rejected/closed state, review actor, timestamp and decision note. Approval and ban lifting are transactional. |
| `app_settings` | `account.registration_policy` stores the disposable-email toggle and allowed domains. Missing policy defaults to blocking disposable emails. |
| universes | id, owner_user_id FK, name, description, genre, project_language, cover_asset_version_id nullable, archived_at, deleted_at |
| project_templates | id, owner_user_id nullable FK cascade (null for global), scope (personal/global), name, description, genre, project_language, category, published, snapshot JSONB (self-contained full project snapshot), stats JSONB, revision |
| universe_members | universe_id FK, user_id FK, role editor/reviewer, invited_by, joined_at; unique project+user |
| universe_invitations | universe_id FK, normalized email, role editor/reviewer, unique token hash, invited_by, expires_at, accepted_at, revoked_at; one active invite per project+email |
| universe_styles | id, universe_id FK, version_no, medium, palette JSONB, lighting, mood, camera notes, aspect_ratio, negative_constraints, approved_at |
| characters | id, universe_id FK, name, persona JSONB (archetype, spectrum, secrets, arcs), persona_revision, graph_x/graph_y nullable coordinates |
| character_versions | id, character_id FK, version_no, identity JSONB typed schema (traits/backstory), status draft/approved, approved_at, immutable once approved |
| character_appearances | id, character_id FK, version_no, character_version_id FK, outfit/accessories/appearance JSONB, approved_at |
| character_references | id, character_version_id FK, appearance_id nullable, slot, asset_version_id FK, status, approved_at, active flag |
| character_relationships | id, universe_id FK cascade, source_character_id FK cascade, target_character_id FK cascade, label, reverse_label, category, direction, status, strength (1..5), description, story_links JSONB, revision; distinct source/target check, universe-scoped |
| locations | id, universe_id, name, place_profile JSONB (type, summary, atmosphere, architecture, history, secrets, linked characters/stories), place_revision, map_x/map_y nullable coordinates |
| location_connections | id, universe_id FK cascade, source_location_id FK cascade, target_location_id FK cascade, label, reverse_label, category, direction, status, travel_time, description, story_links JSONB, revision; distinct source/target check |
| location_versions | location_id, version_no, typed content, status, approved_at |
| location_references | location_version_id, slot/view, asset_version_id, approval |
| world_records | id, universe_id, kind (style/prop/lore/region/organization/culture/history/rule/power), active_version, profile JSONB (tailored per-kind sections, overview, tags, secrets, continuity_notes, multi-links & relations), profile_revision, archived_at |
| props | universe_id, name, description, active_version_id nullable |
| prop_versions | prop_id, version_no, description, reference asset_version_id, approved_at |
| stories | id, universe_id, title, synopsis, content, language, revision, archived_at |
| scenes | story_id, position, title, summary, location_version_id, time_of_day, constraints, revision |
| shots | scene_id, position, title, action, camera, desired_duration_ms, prompt_notes, active_image_version_id/video_version_id nullable, revision, status |
| shot_characters | shot_id, character_version_id, appearance_id, optional role; unique shot+character |
| shot_props | shot_id, prop_version_id, intended state |
| scene_states | scene_id, character/prop/location snapshot references or typed state JSONB, before/after, revision, inputs_hash |
| continuity_checks | scene_id, shot_id nullable, rule_code, rule_version, input_hash, severity, safe details, status open/resolved/acknowledged, acknowledged_by/at |

Use immutable approved versions and typed JSONB for evolving creative fields (validate on all reads/writes, schemaVersion). Model actual relationships via FK; do not put ownership or ledger only in JSON. All selected refs belong to same universe; composite FK or service + tested transaction checks. Unique (entity_id, version_no); retain historical versions selected by a shot. Approved ref selection explicitly active; prefer partial unique index for only one active slot per appropriate version/appearance. Enforce stable ordering with unique position within parent or rank keys; reorder transaction, row lock or optimistic revision. Cycle-safe dependency traversal.

## Asset & storage
| Table | Fields / constraints |
|---|---|
| stored_files | id, owner_user_id, universe_id nullable for user exports, storage_key unique, original_filename, detected_mime, bytes, sha256, width/height, duration_ms, state staging/ready/deleting, timestamps |
| assets | id, universe_id, type image/video/audio/etc, title, source upload/generated/import/mock, active_version_id nullable, archived_at, tags |
| asset_versions | id, asset_id, version_no, file_id FK, source_job_id nullable, prompt/provider safe provenance, status, approved_at |
| asset_dependencies | source_asset_version_id, target_asset_version_id, relation type, unique pair+relation; immutable provenance graph |
| storage_usage | owner_user_id unique, committed_bytes, reserved_bytes counters (reconcile from file references), updated_at |
| storage_reservations | owner_user_id, job_id/upload_id unique, estimated_bytes, status, expires_at, settled_bytes |
| export_jobs | owner_user_id, universe_id, spec JSONB, status, output_file_id, expiry, request ID |

No global cross-user dedup (privacy risk). Dedup within account only if safe reference counting and quota policy support it; simplest initial one immutable file per version. A stored file referenced by approved or active versions cannot be physically deleted before dependencies resolved. Commit/download/delete reconciled; no orphan counted twice. Recycle bin counts until permanent purge; reaper respects dependency and active job reservations. Export temp expiry visible.

## Voice, generation, rendering
| Table | Fields / constraints |
|---|---|
| voice_profiles | universe_id, character_id nullable, name, active_version_id |
| voice_profile_versions | voice_profile_id, version_no, licensed provider_voice_id, model, supported locale/language, settings validated JSONB, approved |
| dialogues | scene_id, shot_id optional, position, character_id, voice_profile_version_id, language, script, timing_ms, output_asset_version_id |
| ai_models | stable model code, provider, endpoint, kind, enabled, capabilities JSONB, allowed_tier, credit_rule_version, rate estimate microUSD, updated_by/at |
| generation_quotes | owner, model/version, normalized params hash, credits, estimated API microUSD, expires_at, storage estimate |
| generation_jobs | id, owner, universe, shot/character/location target optional, parent_batch_id, quote snapshot, kind/model, context_snapshot JSONB, state, idempotency_key, request_id/correlation, provider_request_id nullable, reserve ID, result/error, timestamps |
| generation_attempts | job_id, attempt_no, submission state, provider request ID, safe response info, measured provider cost, retry timestamps |
| generation_outputs | job_id, asset_version_id, logical output index, unique job+index |
| render_jobs | owner, story, input manifest/version references, state, period + reservation ID, duration/resolution, idempotency key |
| render_outputs | render_job_id unique, asset_version_id/file_id, bytes/duration |
| quota_reservations | owner, quota_kind, period_key, resource/job id unique, state, amount |
| outbox_events | id, event_type, domain_id, payload limited safe, created_at, attempts, published_at, dedup key |
| webhook_events | provider, event_id unique per provider, payload_hash, verified received_at, state/proc attempts, correlation, safe metadata (raw payload only if required, encrypted/retention) |

Make provider_request_id unique per provider when non-null. Unique owner+operation+idempotency_key; fingerprint detects different payload reuse. Status transitions validated/locked, no disabling constraints for retry. Durable job domain state separate from pg-boss schema. Avoid storing raw secrets, full customer payment/card info or public provider URLs indefinitely.

## Plans, billing, ledger
| Table | Fields / constraints |
|---|---|
| plans | code explorer/starter/creator/studio unique, name_key, currency, price_cents, version, active |
| plan_limits | plan_id/version, key, integer or explicit boolean, unique plan/version/key |
| subscriptions | user_id, provider, external_customer_id, external_subscription_id unique, plan version, state, period start/end UTC, scheduled_change, provider_updated_at |
| payments | user_id, external_transaction_id unique/provider, kind subscription/topup, amount_cents, currency, product code, status, refund info, settled_at |
| credit_grants | id, owner, source welcome/subscription/topup/adjustment, source event unique, total_credits, expires_at nullable, created_at, applicable feature tier, payment/subscription period ref |
| credit_accounts | owner_user_id unique, optional materialized available/reserved counters for atomic checks; reconcile against ledger and grant allocations |
| credit_reservations | id, owner, job_id unique, total, state, created_at, settlement time |
| credit_allocations | reservation_id, grant_id, amount, committed/released amounts; per-grant accounting and no use of expired grant |
| credit_ledger | id, owner, grant/reservation/job/payment refs as applicable, event key unique, type, amount signed integer and available/reserved effects, created_at, actor/reason; append-only |
| audit_logs | actor, action, entity type/id, safe before/after or hashes, request ID, created_at |
| system_settings | typed key/value, version, updated_by/at (budgets, feature flags, limits); never raw secrets |

Ledger design validated by invariants: total grants minus effective expirations/commits/adjustments = available + active reserved; each grant allocation ≤ grant total; no negative available; each job committed/released at most once per output. Expired allocation released after period end not resurrected. Preserve payment events and credits across data restore/reconciliation. See 11.

## Indices, transaction and deletion
- Index FKs and frequently filtered owner/universe/type/status/created_at; keyset paginate stable created_at+id, ordering by position within parent. Queries always scoped ownership.
- Lock relevant owner/quota account or use atomic conditional writes in transaction to enforce concurrent counts and bytes. Unique check constraints for positive sizes/credits and valid enum. Never rely solely on preflight UI.
- Soft delete when relation referenced; explicit permanent deletion workflow with dependency validation and FS deletion job. Preserve invoice/ledger audit per reviewed retention obligations without exposing deleted PII; anonymize if permitted. Account deletion/export state machine; cancel pending jobs safely.
- Production migration rehearsed on restored staging, backup before change; do not use schema push/drop on production. Production seeder: upsert config, catalog disabled until validated, plans, admin bootstrap via protected task (no default passwords). Dev seeder covers all implemented tables, each plan, characters/scenes, jobs in states, imports, ledger scenarios, and demo local files using mocks; fixture IDs and deterministic data. Seed test-specific scenario on isolated DB.

Project memberships are granted only by accepting an owner-created, email-bound invitation. Persist only a SHA-256 token digest; raw tokens are returned once to the owner for sharing. Enforce seven-day expiry, one-time acceptance, revocation, verified matching account email, and role checks in server services. Ownership stays on `universes.owner_user_id`; membership cannot grant billing, quota, generation, render, or project lifecycle authority.

## Implemented Tables & Columns Added in Migration `0022` (Owner Decision 1B)
| Table / Column | Key Fields & Constraints |
|---|---|
| `voice_profiles`, `voice_profile_versions` | Universe-scoped reusable non-impersonation voice profiles (`name`, `code`, `active_version_id`) and versioned presets (`provider_voice_id`, `language`, `style`, `pace`, `pitch`, `notes`, `approved_at`). Linked from `characters.voice_profile_id` and `dialogue_lines.voice_profile_version_id`. |
| `export_jobs` | Persistent asynchronous ZIP export queue (`kind`: `portable_pack`, `assets_zip`, `account_export`; `status`: `QUEUED`, `PROCESSING`, `COMPLETED`, `FAILED`, `EXPIRED`; `idempotency_key`, `storage_key`, `bytes`, `sha256`, `expires_at`). |
| `asset_dependencies` | Immutable lineage graph (`source_asset_id`, `target_asset_id`, `relation`: `generation_reference`, `video_to_tail_frame`, `clip_to_render`; unique pair+relation). |
| `community_template_listings`, `community_template_unlocks` | Creator Template Library moderated listings (`template_id`, `creator_user_id`, `status`) and free idempotent unlocks (`listing_id`, `member_user_id`, indexed on `(listing_id, member_user_id)` and `(member_user_id, created_at)`). Unlocked listings/templates are protected against creator deletion via transactional `FOR UPDATE` guards. `universes` and `project_templates` carry `source_template_origin` (`original`, `verdant`, `global_template`, `community_template`) and `source_template_id` provenance columns (added in `0025`) to prevent republishing built-in, global, or other creators' community templates. `generation_jobs.moderation_policy_version` and `stored_images.synthetic_policy_version` record content-safety policy provenance. |
| `organizations`, `organization_members`, `organization_invitations` | Organization/team workspaces (`slug`, `owner_user_id`), role memberships (`owner`, `admin`, `editor`, `reviewer`), hashed 7-day single-use invite tokens, and `universes.organization_id` link. |
| Additional columns | `users.onboarding_completed_at`, `users.onboarding_goal`, `users.deleted_at`; `generation_quotes.video_reference_id` (for `video-lipsync`). |

## Implemented Tables & Columns Added in Migration `0023` (Multi-Provider AI & Growth Platform)
| Table / Column | Key Fields & Constraints |
|---|---|
| `provider_api_keys` | Multi-provider AES-256-GCM (+ AAD + HKDF-SHA256) encrypted credential pool (`provider`: `elevenlabs` / `vertex` / `alibaba` / `nexabot`; `credential_type`: `api_key` / `gcp_service_account_json` / `gcp_wif_json`; `label`, `key_prefix`, `encrypted_key`, `credential_metadata` JSONB including NexaBot regular/premium credits & Muse API Unlimited metadata, `priority`, `enabled`, `is_active_pointer` per-provider partial unique index + `CHECK (NOT (is_active_pointer AND NOT enabled))`, `cooldown_until`, `consecutive_errors`, `last_error_code`, sanitized `last_error_message`, `last_used_at`, cached provider credit columns, `created_by`, `updated_by`). Replaces `elevenlabs_api_keys`. |
| `ai_provider_configs` | Dynamic per-provider runtime configuration (`provider` PK: `elevenlabs` / `vertex` / `alibaba` / `nexabot`, `enabled` — `nexabot` seeded `false` by default, `billing_mode`: `credit_pool` / `postpaid`, `region`, allowlisted `endpoint_config` JSONB for Vertex authMode/projectId/location/videoLocation/videoStorageUri, Alibaba region/endpointMode/workspaceId, ElevenLabs dataResidency/webhookEnabled, NexaBot `nexabotPlanMode`, per-job/daily/monthly micro-USD budget caps, `last_health_status`, `last_health_checked_at`, sanitized `last_health_error`, `updated_by`, `updated_at`). |
| `ai_provider_spend_ledger` | Server-side per-provider USD spend reservation & settlement ledger (`provider`: `elevenlabs` / `vertex` / `alibaba` / `nexabot`, `job_id`, `owner_user_id`, `feature`, `model_code`, `model_version`, `status`: `RESERVED` / `COMMITTED` / `RELEASED`, `estimated_micro_usd`, `actual_micro_usd`, `input_tokens`, `output_tokens`, `created_at`, `settled_at`) covering all media, LLM, Vision, prompt-expansion, and support-chat calls. |
| `ai_provider_logs` | Privacy-safe persistent usage & latency telemetry across all Live & Mock AI provider calls (`provider`: `elevenlabs` / `vertex` / `alibaba` / `nexabot` / `mock`, `provider_mode`: `live` / `mock`, `category`: `media` / `llm` / `audio_tool` / `health_check`, `operation`, `feature`, `model_code`, `provider_model_id`, `endpoint`, `status`: `SUCCESS` / `ERROR` / `TIMEOUT` / `BLOCKED`, `http_status`, `response_time_ms`, `started_at`, `completed_at`, `provider_key_id` FK `ON DELETE SET NULL`, `key_label_snapshot`, `key_prefix_snapshot`, `failover_attempts`, `job_id`, `owner_user_id`, `provider_request_id`, token counts, estimated/actual micro-USD cost, sanitized `error_code`/`error_category`/`error_message`, bounded safe `metadata` JSONB — strictly no prompts, dialogue scripts, media payloads, or credentials; auto-pruned hourly by worker per `AI_PROVIDER_LOG_RETENTION_DAYS`, default `90`). |
| `credit_topup_packs` | Admin-configurable credit top-up SKUs (`code`, `name`, `credits`, `price_cents`, `currency`, `active`, `sort_order`, `dodo_product_id_test`, `dodo_product_id_live`), purchasable by all plans including Explorer. |
| `credit_reset_schedules`, `credit_reset_runs` | Admin scheduled bonus credit reset jobs (`schedule_type`: `once`, `recurring_weekly`, `recurring_monthly`; `hour_jakarta`, `minute_jakarta`, `day_of_week`, `day_of_month`, `target_plan_codes`, `expiry_days`, `send_email_notice`, `next_run_at`) and idempotent run audit logs (`run_key`, `eligible_users`, `replenished_users`, `total_credits_granted`, `breakdown_by_plan`). |
| `user_onboarding_responses` | Structured marketing & creator onboarding survey (`user_id` unique, `discovery_source`, `discovery_detail`, `creator_role`, `experience_level`, `primary_goal`, `primary_format`, `team_size`, `ui_locale`, `story_language`, `starter_action`, `completed_at`). |
| `trailer_generations` | Higgsfield-style fast-paced commercial trailer/ad records (`universe_id`, `story_id`, `owner_user_id`, `title`, `preset`, `mode`, `aspect_ratio`, `target_duration_sec`, `hook_headline`, `cta_text`, `beat_sheet`). |
| Additional columns | `vouchers.is_free_plan_voucher`, `vouchers.dodo_discount_id`, `vouchers.dodo_synced_at`; `scenes.camera_angle_mode`, `scenes.camera_angle`; `portfolio_entries.cover_asset_id`, `portfolio_entries.showcase_video_asset_id`, `portfolio_entries.gallery_asset_ids`, `portfolio_entries.category`, `portfolio_entries.tags`, `portfolio_entries.view_count`; `generation_jobs.provider`, `generation_jobs.model_code`, `generation_jobs.model_version`, `generation_jobs.estimated_price_micro_usd`, `generation_jobs.actual_price_micro_usd`, `generation_jobs.provider_key_id` (FK -> `provider_api_keys.id`); `stored_images.render_source` widened to `varchar(24)`; `credit_grants.source` expanded with `BONUS_RESET`; `character_reference_slots.slot` expanded to `('masterSheet', 'accessoriesSheet', 'faceOnly')`; typed JSONB fields extended on `universes.creative_config` (`imageEngineLock`), `character_versions.profile` (`stateVariants[]`, `accessorySlices[]`), `location_versions.details` (`spatialStage`), and `shots.production` (`characterPosture`, `scaleAnchorNote`, `audioMode`, `spatialBlocking`, `multiAnglePlan[]`, `keyframeQaSummary`). |
