CREATE TABLE "credit_reset_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"schedule_id" uuid NOT NULL,
	"run_key" varchar(128) NOT NULL,
	"triggered_by" uuid,
	"status" varchar(20) DEFAULT 'RUNNING' NOT NULL,
	"eligible_users" integer DEFAULT 0 NOT NULL,
	"replenished_users" integer DEFAULT 0 NOT NULL,
	"total_credits_granted" integer DEFAULT 0 NOT NULL,
	"breakdown_by_plan" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"error_message" text,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	CONSTRAINT "credit_reset_runs_run_key_unique" UNIQUE("run_key"),
	CONSTRAINT "credit_reset_runs_status_check" CHECK ("credit_reset_runs"."status" IN ('RUNNING', 'COMPLETED', 'FAILED'))
);
--> statement-breakpoint
CREATE TABLE "credit_reset_schedules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" varchar(120) NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"schedule_type" varchar(24) DEFAULT 'once' NOT NULL,
	"next_run_at" timestamp with time zone,
	"day_of_month" integer,
	"day_of_week" integer,
	"hour_jakarta" integer DEFAULT 0 NOT NULL,
	"minute_jakarta" integer DEFAULT 0 NOT NULL,
	"target_plan_codes" jsonb,
	"expiry_days" integer DEFAULT 30 NOT NULL,
	"send_email_notice" boolean DEFAULT false NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"last_run_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "credit_reset_schedules_type_check" CHECK ("credit_reset_schedules"."schedule_type" IN ('once', 'recurring_weekly', 'recurring_monthly')),
	CONSTRAINT "credit_reset_schedules_time_check" CHECK ("credit_reset_schedules"."hour_jakarta" BETWEEN 0 AND 23 AND "credit_reset_schedules"."minute_jakarta" BETWEEN 0 AND 59 AND "credit_reset_schedules"."expiry_days" BETWEEN 1 AND 365)
);
--> statement-breakpoint
CREATE TABLE "credit_topup_packs" (
	"code" varchar(24) PRIMARY KEY NOT NULL,
	"name" varchar(80) NOT NULL,
	"credits" integer NOT NULL,
	"price_cents" integer NOT NULL,
	"currency" varchar(3) DEFAULT 'USD' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 10 NOT NULL,
	"dodo_product_id_test" varchar(80),
	"dodo_product_id_live" varchar(80),
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "credit_topup_packs_positive_check" CHECK ("credit_topup_packs"."credits" > 0 AND "credit_topup_packs"."price_cents" > 0)
);
--> statement-breakpoint
CREATE TABLE "elevenlabs_api_keys" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"label" varchar(80) NOT NULL,
	"key_prefix" varchar(24) NOT NULL,
	"encrypted_key" text NOT NULL,
	"priority" integer DEFAULT 10 NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"is_active_pointer" boolean DEFAULT false NOT NULL,
	"last_error_code" varchar(48),
	"last_error_message" text,
	"last_error_at" timestamp with time zone,
	"consecutive_errors" integer DEFAULT 0 NOT NULL,
	"last_used_at" timestamp with time zone,
	"cached_remaining_credits" bigint,
	"cached_credit_limit" bigint,
	"cached_character_count" bigint,
	"cached_tier" varchar(48),
	"cached_next_reset_at" timestamp with time zone,
	"credits_checked_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "elevenlabs_api_keys_priority_check" CHECK ("elevenlabs_api_keys"."priority" >= 0),
	CONSTRAINT "elevenlabs_api_keys_errors_check" CHECK ("elevenlabs_api_keys"."consecutive_errors" >= 0)
);
--> statement-breakpoint
CREATE TABLE "trailer_generations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"universe_id" uuid NOT NULL,
	"story_id" uuid,
	"owner_user_id" uuid NOT NULL,
	"title" varchar(120) NOT NULL,
	"preset" varchar(32) NOT NULL,
	"mode" varchar(24) DEFAULT 'remix_existing' NOT NULL,
	"aspect_ratio" varchar(12) DEFAULT '9:16' NOT NULL,
	"target_duration_sec" integer DEFAULT 15 NOT NULL,
	"hook_headline" varchar(160) DEFAULT '' NOT NULL,
	"cta_text" varchar(160) DEFAULT '' NOT NULL,
	"beat_sheet" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "trailer_generations_duration_check" CHECK ("trailer_generations"."target_duration_sec" BETWEEN 10 AND 60)
);
--> statement-breakpoint
CREATE TABLE "user_onboarding_responses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"discovery_source" varchar(32) NOT NULL,
	"discovery_detail" varchar(240) DEFAULT '' NOT NULL,
	"creator_role" varchar(32) NOT NULL,
	"experience_level" varchar(24) DEFAULT 'beginner' NOT NULL,
	"primary_goal" varchar(32) NOT NULL,
	"primary_format" varchar(32) DEFAULT 'vertical_shorts' NOT NULL,
	"team_size" varchar(24) DEFAULT 'solo' NOT NULL,
	"ui_locale" varchar(8) DEFAULT 'en' NOT NULL,
	"story_language" varchar(35) DEFAULT 'en' NOT NULL,
	"starter_action" varchar(24) DEFAULT 'sample' NOT NULL,
	"completed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_onboarding_responses_user_id_unique" UNIQUE("user_id")
);
--> statement-breakpoint
ALTER TABLE "checkout_intents" DROP CONSTRAINT "checkout_intents_amounts";--> statement-breakpoint
ALTER TABLE "users" DROP CONSTRAINT "users_onboarding_goal_check";--> statement-breakpoint
ALTER TABLE "voucher_redemptions" DROP CONSTRAINT "voucher_redemptions_status_check";--> statement-breakpoint
ALTER TABLE "generation_jobs" ALTER COLUMN "provider_endpoint" SET DATA TYPE varchar(160);--> statement-breakpoint
ALTER TABLE "generation_jobs" ALTER COLUMN "provider_request_id" SET DATA TYPE varchar(160);--> statement-breakpoint
ALTER TABLE "generation_model_catalog" ALTER COLUMN "provider" SET DEFAULT 'elevenlabs';--> statement-breakpoint
ALTER TABLE "stored_images" ALTER COLUMN "origin_provider" SET DATA TYPE varchar(160);--> statement-breakpoint
ALTER TABLE "stored_images" ALTER COLUMN "origin_provider" SET DEFAULT '';--> statement-breakpoint
ALTER TABLE "generation_jobs" ADD COLUMN "provider_key_id" uuid;--> statement-breakpoint
ALTER TABLE "portfolio_entries" ADD COLUMN "cover_asset_id" uuid;--> statement-breakpoint
ALTER TABLE "portfolio_entries" ADD COLUMN "showcase_video_asset_id" uuid;--> statement-breakpoint
ALTER TABLE "portfolio_entries" ADD COLUMN "gallery_asset_ids" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "portfolio_entries" ADD COLUMN "category" varchar(48) DEFAULT 'story' NOT NULL;--> statement-breakpoint
ALTER TABLE "portfolio_entries" ADD COLUMN "tags" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "portfolio_entries" ADD COLUMN "featured" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "portfolio_entries" ADD COLUMN "view_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "scenes" ADD COLUMN "camera_angle_mode" varchar(12) DEFAULT 'auto' NOT NULL;--> statement-breakpoint
ALTER TABLE "scenes" ADD COLUMN "camera_angle" varchar(32);--> statement-breakpoint
ALTER TABLE "stored_images" ADD COLUMN "audio_category" varchar(24);--> statement-breakpoint
ALTER TABLE "voucher_redemptions" ADD COLUMN "user_email_snapshot" varchar(320);--> statement-breakpoint
ALTER TABLE "voucher_redemptions" ADD COLUMN "item_kind" varchar(24);--> statement-breakpoint
ALTER TABLE "voucher_redemptions" ADD COLUMN "item_code" varchar(32);--> statement-breakpoint
ALTER TABLE "voucher_redemptions" ADD COLUMN "billing_interval" varchar(10);--> statement-breakpoint
ALTER TABLE "voucher_redemptions" ADD COLUMN "provider_payment_id" varchar(80);--> statement-breakpoint
ALTER TABLE "voucher_redemptions" ADD COLUMN "provider_subscription_id" varchar(80);--> statement-breakpoint
ALTER TABLE "voucher_redemptions" ADD COLUMN "client_ip_hash" varchar(64);--> statement-breakpoint
ALTER TABLE "voucher_redemptions" ADD COLUMN "settled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "vouchers" ADD COLUMN "is_free_plan_voucher" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "vouchers" ADD COLUMN "is_public_promo" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "vouchers" ADD COLUMN "dodo_synced_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "credit_reset_runs" ADD CONSTRAINT "credit_reset_runs_schedule_id_credit_reset_schedules_id_fk" FOREIGN KEY ("schedule_id") REFERENCES "public"."credit_reset_schedules"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_reset_runs" ADD CONSTRAINT "credit_reset_runs_triggered_by_users_id_fk" FOREIGN KEY ("triggered_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_reset_schedules" ADD CONSTRAINT "credit_reset_schedules_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_topup_packs" ADD CONSTRAINT "credit_topup_packs_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "elevenlabs_api_keys" ADD CONSTRAINT "elevenlabs_api_keys_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trailer_generations" ADD CONSTRAINT "trailer_generations_universe_id_universes_id_fk" FOREIGN KEY ("universe_id") REFERENCES "public"."universes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trailer_generations" ADD CONSTRAINT "trailer_generations_story_id_stories_id_fk" FOREIGN KEY ("story_id") REFERENCES "public"."stories"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trailer_generations" ADD CONSTRAINT "trailer_generations_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_onboarding_responses" ADD CONSTRAINT "user_onboarding_responses_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "credit_reset_runs_schedule_idx" ON "credit_reset_runs" USING btree ("schedule_id","started_at");--> statement-breakpoint
CREATE INDEX "credit_reset_schedules_due_idx" ON "credit_reset_schedules" USING btree ("active","next_run_at");--> statement-breakpoint
CREATE INDEX "elevenlabs_api_keys_priority_idx" ON "elevenlabs_api_keys" USING btree ("enabled","priority","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "elevenlabs_api_keys_single_active_idx" ON "elevenlabs_api_keys" USING btree ("is_active_pointer") WHERE "elevenlabs_api_keys"."is_active_pointer" = true;--> statement-breakpoint
CREATE INDEX "trailer_generations_universe_idx" ON "trailer_generations" USING btree ("universe_id","created_at");--> statement-breakpoint
CREATE INDEX "user_onboarding_responses_source_idx" ON "user_onboarding_responses" USING btree ("discovery_source","completed_at");--> statement-breakpoint
CREATE INDEX "user_onboarding_responses_role_idx" ON "user_onboarding_responses" USING btree ("creator_role","completed_at");--> statement-breakpoint
ALTER TABLE "generation_jobs" ADD CONSTRAINT "generation_jobs_provider_key_id_elevenlabs_api_keys_id_fk" FOREIGN KEY ("provider_key_id") REFERENCES "public"."elevenlabs_api_keys"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "portfolio_entries" ADD CONSTRAINT "portfolio_entries_cover_asset_id_stored_images_id_fk" FOREIGN KEY ("cover_asset_id") REFERENCES "public"."stored_images"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "portfolio_entries" ADD CONSTRAINT "portfolio_entries_showcase_video_asset_id_stored_images_id_fk" FOREIGN KEY ("showcase_video_asset_id") REFERENCES "public"."stored_images"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "voucher_redemptions_created_idx" ON "voucher_redemptions" USING btree ("created_at");--> statement-breakpoint
ALTER TABLE "checkout_intents" ADD CONSTRAINT "checkout_intents_amounts" CHECK ("checkout_intents"."price_cents" >= 0 AND "checkout_intents"."credits" > 0 AND "checkout_intents"."discount_cents" >= 0);--> statement-breakpoint
ALTER TABLE "portfolio_entries" ADD CONSTRAINT "portfolio_entries_view_count_check" CHECK ("portfolio_entries"."view_count" >= 0);--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_onboarding_goal_check" CHECK ("users"."onboarding_goal" IS NULL OR "users"."onboarding_goal" IN ('story', 'short_video', 'characters', 'ads_trailer', 'music_audio'));--> statement-breakpoint
ALTER TABLE "voucher_redemptions" ADD CONSTRAINT "voucher_redemptions_status_check" CHECK ("voucher_redemptions"."status" IN ('RESERVED', 'REDEEMED', 'RELEASED', 'REFUNDED'));

--> statement-breakpoint
ALTER TABLE "generation_quotes" DROP CONSTRAINT IF EXISTS "generation_quotes_provider_mode_check";
--> statement-breakpoint
ALTER TABLE "generation_quotes" ADD CONSTRAINT "generation_quotes_provider_mode_check" CHECK ("provider_mode" IN ('mock', 'elevenlabs', 'openrouter', 'direct'));
--> statement-breakpoint
DELETE FROM "generation_model_catalog" WHERE "provider" = 'fal';
--> statement-breakpoint
INSERT INTO "generation_model_catalog" ("code", "version", "active", "enabled", "credits", "kind", "display_name", "provider", "endpoint", "tier", "estimated_cost_micro_usd", "sort_order", "capabilities")
VALUES
  ('image-draft', 2, true, true, 5, 'image', 'Gemini 3.1 Flash Lite (Draft)', 'elevenlabs', 'elevenlabs/flows/image/gemini-3.1-flash-lite-image', 'draft', 20000, 10, '{"operation":"flows_image","providerModelId":"gemini-3.1-flash-lite-image","minReferences":0,"maxReferences":4,"supportedAspectRatios":["1:1","16:9","9:16","4:3","3:4"],"supportsNegativePrompt":false,"maxInputChars":2500,"estimatedBytes":3000000,"resolution":"1K","syncSource":"elevenlabs_spec"}'::jsonb),
  ('image-seedream-lite', 1, true, true, 8, 'image', 'Seedream 5 Lite (2K)', 'elevenlabs', 'elevenlabs/flows/image/bytedance-seedream-5-lite', 'draft', 32000, 20, '{"operation":"flows_image","providerModelId":"bytedance-seedream-5-lite","minReferences":0,"maxReferences":4,"supportedAspectRatios":["1:1","16:9","9:16","4:3","3:4"],"supportsNegativePrompt":false,"maxInputChars":2500,"estimatedBytes":5000000,"resolution":"2K","supportedResolutions":["2K","3K"],"syncSource":"elevenlabs_spec"}'::jsonb),
  ('image-reference', 2, true, true, 12, 'image', 'Gemini 2.5 Flash Image (Reference)', 'elevenlabs', 'elevenlabs/flows/image/gemini-2.5-flash-image', 'standard', 45000, 30, '{"operation":"flows_image","providerModelId":"gemini-2.5-flash-image","minReferences":1,"maxReferences":6,"supportedAspectRatios":["1:1","16:9","9:16","4:3","3:4"],"supportsNegativePrompt":false,"maxInputChars":3000,"estimatedBytes":5000000,"resolution":"1K","syncSource":"elevenlabs_spec"}'::jsonb),
  ('image-flash-pro', 1, true, true, 20, 'image', 'Gemini 3.1 Flash Image (2K)', 'elevenlabs', 'elevenlabs/flows/image/gemini-3.1-flash-image', 'standard', 75000, 35, '{"operation":"flows_image","providerModelId":"gemini-3.1-flash-image","minReferences":0,"maxReferences":6,"supportedAspectRatios":["1:1","16:9","9:16","4:3","3:4"],"supportsNegativePrompt":false,"maxInputChars":3000,"estimatedBytes":8000000,"resolution":"2K","supportedResolutions":["512","1K","2K","4K"],"syncSource":"elevenlabs_spec"}'::jsonb),
  ('image-premium', 2, true, true, 30, 'image', 'Gemini 3 Pro Image (Studio)', 'elevenlabs', 'elevenlabs/flows/image/gemini-3-pro-image', 'premium', 120000, 40, '{"operation":"flows_image","providerModelId":"gemini-3-pro-image","minReferences":0,"maxReferences":6,"supportedAspectRatios":["1:1","16:9","9:16","4:3","3:4"],"supportsNegativePrompt":false,"maxInputChars":3500,"estimatedBytes":12000000,"resolution":"2K","supportedResolutions":["1K","2K","4K"],"syncSource":"elevenlabs_spec"}'::jsonb),
  ('image-gpt-2', 1, true, true, 32, 'image', 'GPT Image 2 (Premium)', 'elevenlabs', 'elevenlabs/flows/image/gpt-image-2', 'premium', 130000, 50, '{"operation":"flows_image","providerModelId":"gpt-image-2","minReferences":0,"maxReferences":5,"supportedAspectRatios":["1:1","16:9","9:16","4:3","3:4"],"supportsNegativePrompt":false,"maxInputChars":3500,"estimatedBytes":12000000,"resolution":"2K","supportedResolutions":["1K","2K","4K"],"syncSource":"elevenlabs_spec"}'::jsonb),
  ('video-preview-4s', 1, true, true, 44, 'video', 'Draft Motion Preview (480p · 4s)', 'elevenlabs', 'elevenlabs/flows/video/bytedance-seedance-v2-mini', 'draft', 176000, 105, '{"operation":"flows_video","providerModelId":"bytedance-seedance-v2-mini","minReferences":0,"maxReferences":2,"supportedAspectRatios":["16:9","9:16","1:1","4:3","3:4"],"durationSeconds":4,"durationSpec":{"mode":"range","minSeconds":4,"maxSeconds":6,"stepSeconds":1,"defaultSeconds":4,"wireType":"number","supportsAutoSplit":false},"creditsPerSecond":11,"supportsNativeAudio":false,"supportsNegativePrompt":false,"maxInputChars":2000,"estimatedBytes":45000000,"resolution":"480p","supportedResolutions":["480p"],"syncSource":"elevenlabs_spec"}'::jsonb),
  ('video-seedance-lite-5s', 2, true, true, 55, 'video', 'Seedance v2 Mini (480p–720p)', 'elevenlabs', 'elevenlabs/flows/video/bytedance-seedance-v2-mini', 'draft', 220000, 110, '{"operation":"flows_video","providerModelId":"bytedance-seedance-v2-mini","minReferences":1,"maxReferences":4,"supportedAspectRatios":["16:9","9:16","1:1","4:3","3:4"],"durationSeconds":5,"durationSpec":{"mode":"range","minSeconds":4,"maxSeconds":15,"stepSeconds":1,"defaultSeconds":5,"wireType":"number","supportsAutoSplit":true},"creditsPerSecond":11,"endFrameParam":"end_frame","supportsNativeAudio":true,"supportsNegativePrompt":false,"maxInputChars":2500,"estimatedBytes":70000000,"resolution":"480p","supportedResolutions":["480p","720p"],"syncSource":"elevenlabs_spec"}'::jsonb),
  ('video-5s', 3, true, true, 65, 'video', 'Seedance v2 Fast (5s / Dynamic)', 'elevenlabs', 'elevenlabs/flows/video/bytedance-seedance-v2-fast', 'standard', 260000, 120, '{"operation":"flows_video","providerModelId":"bytedance-seedance-v2-fast","minReferences":1,"maxReferences":4,"supportedAspectRatios":["16:9","9:16","1:1","4:3","3:4"],"durationSeconds":5,"durationSpec":{"mode":"range","minSeconds":4,"maxSeconds":15,"stepSeconds":1,"defaultSeconds":5,"wireType":"number","supportsAutoSplit":true},"creditsPerSecond":13,"endFrameParam":"end_frame","supportsNativeAudio":true,"supportsNegativePrompt":false,"maxInputChars":2500,"estimatedBytes":100000000,"resolution":"720p","supportedResolutions":["480p","720p"],"syncSource":"elevenlabs_spec"}'::jsonb),
  ('video-10s', 3, true, true, 130, 'video', 'Seedance v2 Fast (10s)', 'elevenlabs', 'elevenlabs/flows/video/bytedance-seedance-v2-fast', 'standard', 520000, 130, '{"operation":"flows_video","providerModelId":"bytedance-seedance-v2-fast","minReferences":1,"maxReferences":4,"supportedAspectRatios":["16:9","9:16","1:1","4:3","3:4"],"durationSeconds":10,"durationSpec":{"mode":"range","minSeconds":4,"maxSeconds":15,"stepSeconds":1,"defaultSeconds":10,"wireType":"number","supportsAutoSplit":true},"creditsPerSecond":13,"endFrameParam":"end_frame","supportsNativeAudio":true,"supportsNegativePrompt":false,"maxInputChars":2500,"estimatedBytes":180000000,"resolution":"720p","supportedResolutions":["480p","720p"],"syncSource":"elevenlabs_spec"}'::jsonb),
  ('video-seedance-pro-5s', 2, true, true, 100, 'video', 'Seedance v2 Pro (1080p)', 'elevenlabs', 'elevenlabs/flows/video/bytedance-seedance-v2', 'premium', 400000, 140, '{"operation":"flows_video","providerModelId":"bytedance-seedance-v2","minReferences":1,"maxReferences":4,"supportedAspectRatios":["16:9","9:16","1:1","4:3","3:4"],"durationSeconds":5,"durationSpec":{"mode":"range","minSeconds":4,"maxSeconds":15,"stepSeconds":1,"defaultSeconds":5,"wireType":"number","supportsAutoSplit":true},"creditsPerSecond":20,"endFrameParam":"end_frame","supportsNativeAudio":true,"supportsNegativePrompt":false,"maxInputChars":2500,"estimatedBytes":140000000,"resolution":"1080p","supportedResolutions":["480p","720p","1080p"],"syncSource":"elevenlabs_spec"}'::jsonb),
  ('video-premium-5s', 2, true, true, 125, 'video', 'Seedance v2.5 Cinema (5s–15s)', 'elevenlabs', 'elevenlabs/flows/video/bytedance-seedance-v2.5', 'premium', 500000, 150, '{"operation":"flows_video","providerModelId":"bytedance-seedance-v2.5","minReferences":1,"maxReferences":4,"supportedAspectRatios":["16:9","9:16","1:1","4:3","3:4"],"durationSeconds":5,"durationSpec":{"mode":"range","minSeconds":4,"maxSeconds":15,"stepSeconds":1,"defaultSeconds":5,"wireType":"number","supportsAutoSplit":true},"creditsPerSecond":25,"endFrameParam":"end_frame","supportsNativeAudio":true,"supportsNegativePrompt":false,"maxInputChars":3000,"estimatedBytes":160000000,"resolution":"1080p","supportedResolutions":["480p","720p","1080p"],"syncSource":"elevenlabs_spec"}'::jsonb),
  ('video-avatar-5s', 1, true, true, 140, 'video', 'Creatify Aurora 2 Talking Avatar', 'elevenlabs', 'elevenlabs/flows/video/creatify-aurora-2', 'premium', 560000, 152, '{"operation":"flows_video","providerModelId":"creatify-aurora-2","minReferences":1,"maxReferences":1,"durationSeconds":5,"durationSpec":{"mode":"range","minSeconds":4,"maxSeconds":15,"stepSeconds":1,"defaultSeconds":5,"wireType":"number","supportsAutoSplit":false},"creditsPerSecond":28,"supportsAudioInput":true,"requiresAudioInput":true,"supportsNegativePrompt":false,"maxInputChars":2000,"estimatedBytes":140000000,"resolution":"720p","supportedResolutions":["480p","720p","1080p"],"avatarMode":true,"syncSource":"elevenlabs_spec"}'::jsonb),
  ('video-lipsync', 2, true, true, 75, 'video', 'ElevenLabs Lip Sync v1', 'elevenlabs', 'elevenlabs/lipsync/eleven_lipsync_v1', 'standard', 300000, 155, '{"operation":"lipsync","providerModelId":"eleven_lipsync_v1","minReferences":0,"maxReferences":0,"requiresVideoInput":true,"requiresAudioInput":true,"supportsAudioInput":true,"durationSeconds":5,"supportsNegativePrompt":false,"maxInputChars":500,"estimatedBytes":120000000,"resolution":"720p","avatarMode":true,"syncSource":"elevenlabs_spec"}'::jsonb),
  ('video-veo-fast-8s', 2, true, true, 200, 'video', 'Veo 3.1 Fast (4s–8s)', 'elevenlabs', 'elevenlabs/flows/video/veo-3.1-fast-generate-001', 'premium', 800000, 165, '{"operation":"flows_video","providerModelId":"veo-3.1-fast-generate-001","minReferences":0,"maxReferences":3,"supportedAspectRatios":["16:9","9:16"],"durationSeconds":8,"durationSpec":{"mode":"enum","allowedSeconds":[4,6,8],"minSeconds":4,"maxSeconds":8,"defaultSeconds":8,"wireType":"number","supportsAutoSplit":true},"creditsPerSecond":25,"endFrameParam":"end_frame","supportsNativeAudio":true,"supportsNegativePrompt":true,"maxInputChars":2500,"estimatedBytes":180000000,"resolution":"720p","supportedResolutions":["720p","1080p"],"syncSource":"elevenlabs_spec"}'::jsonb),
  ('video-veo-pro-8s', 1, true, true, 400, 'video', 'Veo 3.1 Studio (4s–8s · 1080p)', 'elevenlabs', 'elevenlabs/flows/video/veo-3.1-generate-001', 'premium', 1600000, 170, '{"operation":"flows_video","providerModelId":"veo-3.1-generate-001","minReferences":0,"maxReferences":3,"supportedAspectRatios":["16:9","9:16"],"durationSeconds":8,"durationSpec":{"mode":"enum","allowedSeconds":[4,6,8],"minSeconds":4,"maxSeconds":8,"defaultSeconds":8,"wireType":"number","supportsAutoSplit":true},"creditsPerSecond":50,"endFrameParam":"end_frame","supportsNativeAudio":true,"supportsNegativePrompt":true,"maxInputChars":3000,"estimatedBytes":220000000,"resolution":"1080p","supportedResolutions":["720p","1080p"],"syncSource":"elevenlabs_spec"}'::jsonb),
  ('voice-flash', 1, true, true, 20, 'audio', 'ElevenLabs Flash v2.5 (Fast TTS)', 'elevenlabs', 'elevenlabs/tts/eleven_flash_v2_5', 'draft', 80000, 305, '{"operation":"tts","providerModelId":"eleven_flash_v2_5","audioCategory":"voice","minReferences":0,"maxReferences":0,"maxInputChars":4000,"estimatedBytes":15000000,"syncSource":"elevenlabs_spec"}'::jsonb),
  ('voice-en', 3, true, true, 40, 'audio', 'ElevenLabs Multilingual v2 (EN)', 'elevenlabs', 'elevenlabs/tts/eleven_multilingual_v2', 'standard', 165000, 310, '{"operation":"tts","providerModelId":"eleven_multilingual_v2","audioCategory":"voice","minReferences":0,"maxReferences":0,"language":"en","maxInputChars":4000,"estimatedBytes":20000000,"syncSource":"elevenlabs_spec"}'::jsonb),
  ('voice-id', 3, true, true, 40, 'audio', 'ElevenLabs Multilingual v2 (ID)', 'elevenlabs', 'elevenlabs/tts/eleven_multilingual_v2', 'standard', 165000, 320, '{"operation":"tts","providerModelId":"eleven_multilingual_v2","audioCategory":"voice","minReferences":0,"maxReferences":0,"language":"id","maxInputChars":4000,"estimatedBytes":20000000,"syncSource":"elevenlabs_spec"}'::jsonb),
  ('voice-v3', 1, true, true, 45, 'audio', 'ElevenLabs v3 Expressive TTS', 'elevenlabs', 'elevenlabs/tts/eleven_v3', 'premium', 180000, 325, '{"operation":"tts","providerModelId":"eleven_v3","audioCategory":"voice","minReferences":0,"maxReferences":0,"maxInputChars":4000,"estimatedBytes":20000000,"syncSource":"elevenlabs_spec"}'::jsonb),
  ('audio-dialogue', 1, true, true, 45, 'audio', 'ElevenLabs Multi-Speaker Dialogue', 'elevenlabs', 'elevenlabs/text-to-dialogue/eleven_v3', 'standard', 180000, 330, '{"operation":"dialogue","providerModelId":"eleven_v3","audioCategory":"dialogue","minReferences":0,"maxReferences":0,"maxInputChars":5000,"estimatedBytes":25000000,"syncSource":"elevenlabs_spec"}'::jsonb),
  ('audio-sfx', 1, true, true, 15, 'audio', 'ElevenLabs Sound Effects v3', 'elevenlabs', 'elevenlabs/sound-generation/eleven_text_to_sound_v3', 'standard', 60000, 335, '{"operation":"sfx","providerModelId":"eleven_text_to_sound_v3","audioCategory":"sfx","minReferences":0,"maxReferences":0,"durationSeconds":5,"durationSpec":{"mode":"range","minSeconds":1,"maxSeconds":30,"stepSeconds":1,"defaultSeconds":5,"wireType":"number","supportsAutoSplit":false},"supportsLoop":true,"maxInputChars":1000,"estimatedBytes":10000000,"syncSource":"elevenlabs_spec"}'::jsonb),
  ('audio-music', 1, true, true, 30, 'audio', 'ElevenLabs AI Music v2.5', 'elevenlabs', 'elevenlabs/music/music_v2_5', 'standard', 120000, 340, '{"operation":"music","providerModelId":"music_v2_5","audioCategory":"music","minReferences":0,"maxReferences":0,"durationSeconds":30,"durationSpec":{"mode":"range","minSeconds":5,"maxSeconds":180,"stepSeconds":5,"defaultSeconds":30,"wireType":"number","supportsAutoSplit":false},"creditsPerBlockSeconds":30,"supportsInstrumentalToggle":true,"maxInputChars":2000,"estimatedBytes":30000000,"syncSource":"elevenlabs_spec"}'::jsonb),
  ('audio-video-to-music', 1, true, true, 60, 'audio', 'ElevenLabs Video-to-Music Soundtrack', 'elevenlabs', 'elevenlabs/music/video-to-music', 'premium', 240000, 345, '{"operation":"video_to_music","providerModelId":"music_v2_5","audioCategory":"music","minReferences":0,"maxReferences":0,"requiresVideoInput":true,"maxInputChars":1000,"estimatedBytes":30000000,"syncSource":"elevenlabs_spec"}'::jsonb),
  ('audio-stem-separation', 1, true, true, 40, 'audio', 'ElevenLabs Music Stem Separation', 'elevenlabs', 'elevenlabs/music/stem-separation', 'standard', 160000, 350, '{"operation":"stem_separation","audioCategory":"stems","minReferences":0,"maxReferences":0,"requiresAudioInput":true,"supportsAudioInput":true,"maxInputChars":500,"estimatedBytes":30000000,"syncSource":"elevenlabs_spec"}'::jsonb),
  ('audio-scribe', 1, true, true, 15, 'audio', 'ElevenLabs Scribe v2 (AI Auto Caption)', 'elevenlabs', 'elevenlabs/speech-to-text/scribe_v2', 'standard', 55000, 355, '{"operation":"stt","providerModelId":"scribe_v2","minReferences":0,"maxReferences":0,"maxInputChars":0,"estimatedBytes":15000000,"syncSource":"elevenlabs_spec"}'::jsonb),
  ('audio-isolation', 1, true, true, 40, 'audio', 'ElevenLabs Audio Isolation (Voice Cleaner)', 'elevenlabs', 'elevenlabs/audio-isolation', 'standard', 165000, 360, '{"operation":"audio_isolation","audioCategory":"isolated","minReferences":0,"maxReferences":0,"requiresAudioInput":true,"supportsAudioInput":true,"maxInputChars":500,"estimatedBytes":25000000,"syncSource":"elevenlabs_spec"}'::jsonb),
  ('audio-voice-changer', 1, true, true, 45, 'audio', 'ElevenLabs Voice Changer (Speech-to-Speech)', 'elevenlabs', 'elevenlabs/voice-changer/eleven_multilingual_sts_v2', 'premium', 180000, 365, '{"operation":"voice_changer","providerModelId":"eleven_multilingual_sts_v2","audioCategory":"voice_change","minReferences":0,"maxReferences":0,"requiresAudioInput":true,"supportsAudioInput":true,"maxInputChars":500,"estimatedBytes":25000000,"syncSource":"elevenlabs_spec"}'::jsonb),
  ('audio-voice-design', 1, true, true, 65, 'audio', 'ElevenLabs Custom Voice Design', 'elevenlabs', 'elevenlabs/text-to-voice/design', 'premium', 260000, 370, '{"operation":"voice_design","providerModelId":"eleven_ttv_v3","audioCategory":"voice","minReferences":0,"maxReferences":0,"maxInputChars":1000,"estimatedBytes":15000000,"syncSource":"elevenlabs_spec"}'::jsonb),
  ('audio-dubbing', 1, true, true, 150, 'audio', 'ElevenLabs AI Audio Dubbing', 'elevenlabs', 'elevenlabs/dubbing', 'premium', 600000, 375, '{"operation":"dubbing","audioCategory":"dub","minReferences":0,"maxReferences":0,"requiresAudioInput":true,"supportsAudioInput":true,"maxInputChars":500,"estimatedBytes":30000000,"syncSource":"elevenlabs_spec"}'::jsonb)
ON CONFLICT ("code", "version") DO NOTHING;
--> statement-breakpoint
INSERT INTO "credit_topup_packs" ("code", "name", "credits", "price_cents", "currency", "active", "sort_order")
VALUES
  ('small', 'Starter Boost', 300, 999, 'USD', true, 10),
  ('medium', 'Creator Boost', 1000, 2799, 'USD', true, 20),
  ('large', 'Studio Boost', 2500, 5999, 'USD', true, 30),
  ('mega', 'Production Mega', 6000, 12999, 'USD', true, 40)
ON CONFLICT ("code") DO NOTHING;
--> statement-breakpoint
UPDATE "vouchers" SET "is_public_promo" = true WHERE "code" = 'KISALORA10';
--> statement-breakpoint
ALTER TABLE "character_reference_slots" DROP CONSTRAINT IF EXISTS "character_reference_slots_slot_check";
--> statement-breakpoint
ALTER TABLE "character_reference_slots" ADD CONSTRAINT "character_reference_slots_slot_check" CHECK ("slot" IN ('masterSheet', 'accessoriesSheet', 'front', 'back', 'sideLeft', 'sideRight', 'threeQuarter', 'faceDetail', 'bodyDetail', 'outfitDetail', 'expression', 'pose'));
