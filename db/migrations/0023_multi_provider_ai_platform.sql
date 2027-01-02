CREATE TABLE "ai_provider_configs" (
	"provider" varchar(24) PRIMARY KEY NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"billing_mode" varchar(24) NOT NULL,
	"region" varchar(64) DEFAULT 'global' NOT NULL,
	"endpoint_config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"max_job_micro_usd" bigint,
	"daily_budget_micro_usd" bigint,
	"monthly_budget_micro_usd" bigint,
	"last_health_status" varchar(24),
	"last_health_checked_at" timestamp with time zone,
	"last_health_error" text,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_provider_configs_provider_check" CHECK ("ai_provider_configs"."provider" IN ('elevenlabs', 'vertex', 'alibaba', 'nexabot')),
	CONSTRAINT "ai_provider_configs_billing_check" CHECK ("ai_provider_configs"."billing_mode" IN ('credit_pool', 'postpaid')),
	CONSTRAINT "ai_provider_configs_budget_check" CHECK (("ai_provider_configs"."max_job_micro_usd" IS NULL OR "ai_provider_configs"."max_job_micro_usd" > 0) AND ("ai_provider_configs"."daily_budget_micro_usd" IS NULL OR "ai_provider_configs"."daily_budget_micro_usd" > 0) AND ("ai_provider_configs"."monthly_budget_micro_usd" IS NULL OR "ai_provider_configs"."monthly_budget_micro_usd" > 0))
);
--> statement-breakpoint
CREATE TABLE "ai_provider_spend_ledger" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider" varchar(24) NOT NULL,
	"job_id" uuid,
	"owner_user_id" uuid,
	"feature" varchar(32) NOT NULL,
	"model_code" varchar(40) NOT NULL,
	"model_version" integer DEFAULT 1 NOT NULL,
	"status" varchar(16) DEFAULT 'RESERVED' NOT NULL,
	"estimated_micro_usd" bigint NOT NULL,
	"actual_micro_usd" bigint,
	"input_tokens" integer,
	"output_tokens" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"settled_at" timestamp with time zone,
	CONSTRAINT "ai_provider_spend_provider_check" CHECK ("ai_provider_spend_ledger"."provider" IN ('elevenlabs', 'vertex', 'alibaba', 'nexabot', 'mock')),
	CONSTRAINT "ai_provider_spend_status_check" CHECK ("ai_provider_spend_ledger"."status" IN ('RESERVED', 'COMMITTED', 'RELEASED')),
	CONSTRAINT "ai_provider_spend_amounts_check" CHECK ("ai_provider_spend_ledger"."estimated_micro_usd" >= 0 AND ("ai_provider_spend_ledger"."actual_micro_usd" IS NULL OR "ai_provider_spend_ledger"."actual_micro_usd" >= 0))
);
--> statement-breakpoint
CREATE TABLE "ai_provider_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider" varchar(24) NOT NULL,
	"provider_mode" varchar(8) NOT NULL,
	"category" varchar(24) NOT NULL,
	"operation" varchar(48) NOT NULL,
	"feature" varchar(48) DEFAULT 'general' NOT NULL,
	"model_code" varchar(48),
	"provider_model_id" varchar(80),
	"endpoint" varchar(160),
	"status" varchar(16) NOT NULL,
	"http_status" integer,
	"response_time_ms" integer NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"completed_at" timestamp with time zone NOT NULL,
	"provider_key_id" uuid,
	"key_label_snapshot" varchar(80),
	"key_prefix_snapshot" varchar(64),
	"failover_attempts" integer DEFAULT 0 NOT NULL,
	"job_id" uuid,
	"owner_user_id" uuid,
	"provider_request_id" varchar(160),
	"input_tokens" integer,
	"output_tokens" integer,
	"cached_tokens" integer,
	"estimated_cost_micro_usd" bigint,
	"actual_cost_micro_usd" bigint,
	"error_code" varchar(64),
	"error_category" varchar(32),
	"error_message" text,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_provider_logs_provider_check" CHECK ("ai_provider_logs"."provider" IN ('elevenlabs', 'vertex', 'alibaba', 'nexabot', 'mock')),
	CONSTRAINT "ai_provider_logs_mode_check" CHECK ("ai_provider_logs"."provider_mode" IN ('live', 'mock')),
	CONSTRAINT "ai_provider_logs_category_check" CHECK ("ai_provider_logs"."category" IN ('media', 'llm', 'audio_tool', 'health_check')),
	CONSTRAINT "ai_provider_logs_status_check" CHECK ("ai_provider_logs"."status" IN ('SUCCESS', 'ERROR', 'TIMEOUT', 'BLOCKED')),
	CONSTRAINT "ai_provider_logs_timing_check" CHECK ("ai_provider_logs"."response_time_ms" >= 0 AND "ai_provider_logs"."failover_attempts" >= 0),
	CONSTRAINT "ai_provider_logs_metrics_check" CHECK (("ai_provider_logs"."input_tokens" IS NULL OR "ai_provider_logs"."input_tokens" >= 0) AND ("ai_provider_logs"."output_tokens" IS NULL OR "ai_provider_logs"."output_tokens" >= 0) AND ("ai_provider_logs"."cached_tokens" IS NULL OR "ai_provider_logs"."cached_tokens" >= 0) AND ("ai_provider_logs"."estimated_cost_micro_usd" IS NULL OR "ai_provider_logs"."estimated_cost_micro_usd" >= 0) AND ("ai_provider_logs"."actual_cost_micro_usd" IS NULL OR "ai_provider_logs"."actual_cost_micro_usd" >= 0))
);
--> statement-breakpoint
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
CREATE TABLE "provider_api_keys" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider" varchar(24) NOT NULL,
	"credential_type" varchar(32) DEFAULT 'api_key' NOT NULL,
	"label" varchar(80) NOT NULL,
	"key_prefix" varchar(64) NOT NULL,
	"encrypted_key" text NOT NULL,
	"credential_metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"priority" integer DEFAULT 10 NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"is_active_pointer" boolean DEFAULT false NOT NULL,
	"cooldown_until" timestamp with time zone,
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
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "provider_api_keys_provider_check" CHECK ("provider_api_keys"."provider" IN ('elevenlabs', 'vertex', 'alibaba', 'nexabot')),
	CONSTRAINT "provider_api_keys_type_check" CHECK ("provider_api_keys"."credential_type" IN ('api_key', 'gcp_service_account_json', 'gcp_wif_json')),
	CONSTRAINT "provider_api_keys_priority_check" CHECK ("provider_api_keys"."priority" >= 0),
	CONSTRAINT "provider_api_keys_errors_check" CHECK ("provider_api_keys"."consecutive_errors" >= 0),
	CONSTRAINT "provider_api_keys_active_enabled_check" CHECK (NOT ("provider_api_keys"."is_active_pointer" AND NOT "provider_api_keys"."enabled"))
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
ALTER TABLE "stored_images" ALTER COLUMN "render_source" SET DATA TYPE varchar(24);--> statement-breakpoint
ALTER TABLE "stored_images" ALTER COLUMN "render_source" SET DEFAULT 'upload';--> statement-breakpoint
ALTER TABLE "stored_images" ALTER COLUMN "origin_provider" SET DATA TYPE varchar(160);--> statement-breakpoint
ALTER TABLE "stored_images" ALTER COLUMN "origin_provider" SET DEFAULT '';--> statement-breakpoint
ALTER TABLE "generation_jobs" ADD COLUMN "provider" varchar(24);--> statement-breakpoint
ALTER TABLE "generation_jobs" ADD COLUMN "model_code" varchar(40);--> statement-breakpoint
ALTER TABLE "generation_jobs" ADD COLUMN "model_version" integer;--> statement-breakpoint
ALTER TABLE "generation_jobs" ADD COLUMN "estimated_price_micro_usd" bigint;--> statement-breakpoint
ALTER TABLE "generation_jobs" ADD COLUMN "actual_price_micro_usd" bigint;--> statement-breakpoint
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
ALTER TABLE "ai_provider_configs" ADD CONSTRAINT "ai_provider_configs_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_provider_spend_ledger" ADD CONSTRAINT "ai_provider_spend_ledger_job_id_generation_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."generation_jobs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_provider_spend_ledger" ADD CONSTRAINT "ai_provider_spend_ledger_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_provider_logs" ADD CONSTRAINT "ai_provider_logs_provider_key_id_provider_api_keys_id_fk" FOREIGN KEY ("provider_key_id") REFERENCES "public"."provider_api_keys"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_provider_logs" ADD CONSTRAINT "ai_provider_logs_job_id_generation_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."generation_jobs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_provider_logs" ADD CONSTRAINT "ai_provider_logs_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_reset_runs" ADD CONSTRAINT "credit_reset_runs_schedule_id_credit_reset_schedules_id_fk" FOREIGN KEY ("schedule_id") REFERENCES "public"."credit_reset_schedules"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_reset_runs" ADD CONSTRAINT "credit_reset_runs_triggered_by_users_id_fk" FOREIGN KEY ("triggered_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_reset_schedules" ADD CONSTRAINT "credit_reset_schedules_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_topup_packs" ADD CONSTRAINT "credit_topup_packs_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "provider_api_keys" ADD CONSTRAINT "provider_api_keys_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "provider_api_keys" ADD CONSTRAINT "provider_api_keys_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trailer_generations" ADD CONSTRAINT "trailer_generations_universe_id_universes_id_fk" FOREIGN KEY ("universe_id") REFERENCES "public"."universes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trailer_generations" ADD CONSTRAINT "trailer_generations_story_id_stories_id_fk" FOREIGN KEY ("story_id") REFERENCES "public"."stories"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trailer_generations" ADD CONSTRAINT "trailer_generations_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_onboarding_responses" ADD CONSTRAINT "user_onboarding_responses_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_provider_spend_provider_created_idx" ON "ai_provider_spend_ledger" USING btree ("provider","created_at");--> statement-breakpoint
CREATE INDEX "ai_provider_spend_job_idx" ON "ai_provider_spend_ledger" USING btree ("job_id");--> statement-breakpoint
CREATE INDEX "ai_provider_spend_active_idx" ON "ai_provider_spend_ledger" USING btree ("provider","status","created_at") WHERE "ai_provider_spend_ledger"."status" IN ('RESERVED', 'COMMITTED');--> statement-breakpoint
CREATE INDEX "ai_provider_logs_created_idx" ON "ai_provider_logs" USING btree ("created_at","id");--> statement-breakpoint
CREATE INDEX "ai_provider_logs_provider_created_idx" ON "ai_provider_logs" USING btree ("provider","created_at");--> statement-breakpoint
CREATE INDEX "ai_provider_logs_status_created_idx" ON "ai_provider_logs" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "ai_provider_logs_mode_created_idx" ON "ai_provider_logs" USING btree ("provider_mode","created_at");--> statement-breakpoint
CREATE INDEX "ai_provider_logs_category_created_idx" ON "ai_provider_logs" USING btree ("category","created_at");--> statement-breakpoint
CREATE INDEX "ai_provider_logs_job_idx" ON "ai_provider_logs" USING btree ("job_id");--> statement-breakpoint
CREATE INDEX "ai_provider_logs_key_idx" ON "ai_provider_logs" USING btree ("provider_key_id","created_at");--> statement-breakpoint
CREATE INDEX "credit_reset_runs_schedule_idx" ON "credit_reset_runs" USING btree ("schedule_id","started_at");--> statement-breakpoint
CREATE INDEX "credit_reset_schedules_due_idx" ON "credit_reset_schedules" USING btree ("active","next_run_at");--> statement-breakpoint
CREATE INDEX "provider_api_keys_priority_idx" ON "provider_api_keys" USING btree ("provider","enabled","priority","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "provider_api_keys_single_active_idx" ON "provider_api_keys" USING btree ("provider") WHERE "provider_api_keys"."is_active_pointer" = true;--> statement-breakpoint
CREATE INDEX "trailer_generations_universe_idx" ON "trailer_generations" USING btree ("universe_id","created_at");--> statement-breakpoint
CREATE INDEX "user_onboarding_responses_source_idx" ON "user_onboarding_responses" USING btree ("discovery_source","completed_at");--> statement-breakpoint
CREATE INDEX "user_onboarding_responses_role_idx" ON "user_onboarding_responses" USING btree ("creator_role","completed_at");--> statement-breakpoint
ALTER TABLE "generation_jobs" ADD CONSTRAINT "generation_jobs_provider_key_id_provider_api_keys_id_fk" FOREIGN KEY ("provider_key_id") REFERENCES "public"."provider_api_keys"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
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
ALTER TABLE "generation_quotes" ADD CONSTRAINT "generation_quotes_provider_mode_check" CHECK ("provider_mode" IN ('mock', 'elevenlabs', 'vertex', 'alibaba', 'nexabot', 'openrouter', 'direct'));
--> statement-breakpoint
INSERT INTO "ai_provider_configs" ("provider", "enabled", "billing_mode", "region", "endpoint_config")
VALUES
  ('elevenlabs', true, 'credit_pool', 'global', '{"dataResidency":"global","webhookEnabled":false}'::jsonb),
  ('vertex', true, 'postpaid', 'global', '{"authMode":"auto","location":"global","videoLocation":"us-central1"}'::jsonb),
  ('alibaba', true, 'postpaid', 'ap-southeast-1', '{"region":"ap-southeast-1","endpointMode":"dashscope_intl"}'::jsonb),
  ('nexabot', false, 'credit_pool', 'id', '{"nexabotPlanMode":"auto"}'::jsonb)
ON CONFLICT ("provider") DO NOTHING;
--> statement-breakpoint
DELETE FROM "generation_model_catalog" WHERE "provider" IN ('fal', 'openrouter');
--> statement-breakpoint
INSERT INTO "generation_model_catalog" ("code", "version", "active", "enabled", "credits", "kind", "display_name", "provider", "endpoint", "tier", "estimated_cost_micro_usd", "sort_order", "capabilities")
VALUES
  ('image-draft', 3, true, true, 4, 'image', 'Z-Image Turbo (Fast Draft)', 'alibaba', 'alibaba/image/z-image-turbo', 'draft', 15000, 10, '{"operation":"alibaba_image","providerModelId":"z-image-turbo","minReferences":0,"maxReferences":0,"supportedAspectRatios":["1:1","16:9","9:16","4:3","3:4"],"supportsNegativePrompt":false,"allowWelcomeCredits":true,"maxInputChars":2500,"estimatedBytes":3000000,"resolution":"1K","supportedResolutions":["1K","2K"],"syncSource":"provider_spec"}'::jsonb),
  ('image-wan-standard', 1, true, true, 7, 'image', 'Wan 2.7 Image (2K Sheets)', 'alibaba', 'alibaba/image/wan2.7-image', 'draft', 27500, 20, '{"operation":"alibaba_image","providerModelId":"wan2.7-image","minReferences":0,"maxReferences":9,"supportedAspectRatios":["1:1","16:9","9:16","4:3","3:4"],"supportsNegativePrompt":false,"allowWelcomeCredits":true,"maxInputChars":3000,"estimatedBytes":5000000,"resolution":"2K","supportedResolutions":["1K","2K"],"syncSource":"provider_spec"}'::jsonb),
  ('image-qwen-text', 1, true, true, 8, 'image', 'Qwen-Image 3.0 (Typography & Edit)', 'alibaba', 'alibaba/image/qwen-image-3.0', 'standard', 30000, 30, '{"operation":"alibaba_image","providerModelId":"qwen-image-3.0","minReferences":0,"maxReferences":3,"supportedAspectRatios":["1:1","16:9","9:16","4:3","3:4"],"supportsNegativePrompt":false,"allowWelcomeCredits":true,"maxInputChars":3000,"estimatedBytes":6000000,"resolution":"2K","supportedResolutions":["1K","2K"],"syncSource":"provider_spec"}'::jsonb),
  ('image-reference', 3, true, true, 9, 'image', 'Nano Banana 2.1 (Character Ref)', 'vertex', 'vertex/image/gemini-nano-banana-2.1', 'standard', 34000, 40, '{"operation":"vertex_image","providerModelId":"gemini-nano-banana-2.1","minReferences":1,"maxReferences":14,"supportedAspectRatios":["1:1","16:9","9:16","4:3","3:4"],"supportsNegativePrompt":false,"allowWelcomeCredits":true,"maxInputChars":3500,"estimatedBytes":6000000,"resolution":"1K","supportedResolutions":["1K","2K","4K"],"resolutionPricing":{"1K":{"credits":9,"costMicroUsd":34000},"2K":{"credits":13,"costMicroUsd":50000},"4K":{"credits":28,"costMicroUsd":113000}},"syncSource":"provider_spec"}'::jsonb),
  ('image-nano-banana-3', 1, true, true, 14, 'image', 'Nano Banana 3 (Studio & Mask Edit)', 'vertex', 'vertex/image/gemini-nano-banana-3', 'premium', 50000, 50, '{"operation":"vertex_image","providerModelId":"gemini-nano-banana-3","minReferences":0,"maxReferences":14,"supportedAspectRatios":["1:1","16:9","9:16","4:3","3:4"],"supportsNegativePrompt":false,"supportsMaskInpaint":true,"allowWelcomeCredits":true,"maxInputChars":3500,"estimatedBytes":12000000,"resolution":"2K","supportedResolutions":["1K","2K","4K"],"resolutionPricing":{"1K":{"credits":10,"costMicroUsd":34000},"2K":{"credits":14,"costMicroUsd":50000},"4K":{"credits":28,"costMicroUsd":113000}},"syncSource":"provider_spec"}'::jsonb),
  ('image-wan-pro', 1, true, true, 19, 'image', 'Wan 2.7 Image Pro (4K Multi-Edit)', 'alibaba', 'alibaba/image/wan2.7-image-pro', 'premium', 75000, 60, '{"operation":"alibaba_image","providerModelId":"wan2.7-image-pro","minReferences":0,"maxReferences":9,"supportedAspectRatios":["1:1","16:9","9:16","4:3","3:4"],"supportsNegativePrompt":false,"supportsMaskInpaint":true,"allowWelcomeCredits":true,"maxInputChars":3500,"estimatedBytes":12000000,"resolution":"2K","supportedResolutions":["1K","2K","4K"],"syncSource":"provider_spec"}'::jsonb),
  ('video-preview-4s', 2, true, true, 29, 'video', 'Veo 3.1 Lite (Draft 720p · 4s)', 'vertex', 'vertex/video/veo-3.1-lite-generate-001', 'draft', 120000, 105, '{"operation":"vertex_veo","providerModelId":"veo-3.1-lite-generate-001","minReferences":0,"maxReferences":1,"supportedAspectRatios":["16:9","9:16"],"durationSeconds":4,"durationSpec":{"mode":"enum","allowedSeconds":[4,6,8],"minSeconds":4,"maxSeconds":8,"defaultSeconds":4,"wireType":"number","supportsAutoSplit":false},"creditsPerSecond":7.25,"costMicroUsdPerSecond":30000,"videoRateByResolution":{"720p":{"creditsPerSecond":7.25,"costMicroUsdPerSecond":30000,"audioCreditsPerSecond":12,"audioCostMicroUsdPerSecond":50000},"1080p":{"creditsPerSecond":10,"costMicroUsdPerSecond":40000,"audioCreditsPerSecond":20,"audioCostMicroUsdPerSecond":80000}},"supportsNativeAudio":true,"supportsNegativePrompt":true,"allowWelcomeCredits":true,"maxInputChars":2000,"estimatedBytes":60000000,"resolution":"720p","supportedResolutions":["720p","1080p"],"syncSource":"provider_spec"}'::jsonb),
  ('video-happywan-draft', 1, true, true, 60, 'video', 'HappyWan Multi-Ref (480p–1080p)', 'alibaba', 'alibaba/video/happywan', 'draft', 250000, 115, '{"operation":"alibaba_video","providerModelId":"happywan","minReferences":0,"maxReferences":12,"supportedAspectRatios":["16:9","9:16","1:1","4:3","3:4"],"durationSeconds":5,"durationSpec":{"mode":"range","minSeconds":2,"maxSeconds":45,"stepSeconds":1,"defaultSeconds":5,"wireType":"number","supportsAutoSplit":true},"creditsPerSecond":12,"costMicroUsdPerSecond":50000,"videoRateByResolution":{"480p":{"creditsPerSecond":12,"costMicroUsdPerSecond":50000},"720p":{"creditsPerSecond":25,"costMicroUsdPerSecond":100000},"1080p":{"creditsPerSecond":50,"costMicroUsdPerSecond":200000}},"chargesVideoReferenceSeconds":true,"endFrameParam":"last_frame","supportsNativeAudio":true,"supportsVideoReference":true,"supportsAudioInput":true,"supportsDrivingAudio":true,"supportsNegativePrompt":false,"maxInputChars":3000,"estimatedBytes":140000000,"resolution":"480p","supportedResolutions":["480p","720p","1080p"],"syncSource":"provider_spec"}'::jsonb),
  ('video-omni-flash', 1, true, true, 85, 'video', 'Gemini Omni 1.2 Flash (Native Audio)', 'vertex', 'vertex/video/gemini-omni-1.2-flash', 'standard', 350000, 125, '{"operation":"vertex_omni","providerModelId":"gemini-omni-1.2-flash","minReferences":0,"maxReferences":3,"supportedAspectRatios":["16:9","9:16","1:1"],"durationSeconds":5,"durationSpec":{"mode":"range","minSeconds":3,"maxSeconds":15,"stepSeconds":1,"defaultSeconds":5,"wireType":"number","supportsAutoSplit":true},"creditsPerSecond":17,"costMicroUsdPerSecond":70000,"videoRateByResolution":{"720p":{"creditsPerSecond":17,"costMicroUsdPerSecond":70000},"1080p":{"creditsPerSecond":25,"costMicroUsdPerSecond":100000}},"endFrameParam":"last_frame","supportsNativeAudio":true,"supportsNegativePrompt":false,"maxInputChars":2500,"estimatedBytes":140000000,"resolution":"720p","supportedResolutions":["720p","1080p"],"syncSource":"provider_spec"}'::jsonb),
  ('video-wan-standard', 1, true, true, 125, 'video', 'Wan 2.7 Production (2s–15s · Audio Sync)', 'alibaba', 'alibaba/video/wan2.7-i2v', 'standard', 500000, 135, '{"operation":"alibaba_video","providerModelId":"wan2.7-i2v","secondaryProviderModelId":"wan2.7-t2v","minReferences":0,"maxReferences":5,"supportedAspectRatios":["16:9","9:16","1:1","4:3","3:4"],"durationSeconds":5,"durationSpec":{"mode":"range","minSeconds":2,"maxSeconds":15,"stepSeconds":1,"defaultSeconds":5,"wireType":"number","supportsAutoSplit":true},"creditsPerSecond":25,"costMicroUsdPerSecond":100000,"videoRateByResolution":{"720p":{"creditsPerSecond":25,"costMicroUsdPerSecond":100000},"1080p":{"creditsPerSecond":38,"costMicroUsdPerSecond":150000}},"endFrameParam":"last_frame","supportsAudioInput":true,"supportsDrivingAudio":true,"avatarMode":true,"supportsNegativePrompt":false,"maxInputChars":2500,"estimatedBytes":150000000,"resolution":"720p","supportedResolutions":["720p","1080p"],"syncSource":"provider_spec"}'::jsonb),
  ('video-veo-fast-8s', 3, true, true, 200, 'video', 'Veo 3.1 Fast (4s–8s)', 'vertex', 'vertex/video/veo-3.1-fast-generate-001', 'premium', 800000, 155, '{"operation":"vertex_veo","providerModelId":"veo-3.1-fast-generate-001","minReferences":0,"maxReferences":3,"supportedAspectRatios":["16:9","9:16"],"durationSeconds":8,"durationSpec":{"mode":"enum","allowedSeconds":[4,6,8],"minSeconds":4,"maxSeconds":8,"defaultSeconds":8,"wireType":"number","supportsAutoSplit":true},"creditsPerSecond":20,"costMicroUsdPerSecond":80000,"videoRateByResolution":{"720p":{"creditsPerSecond":20,"costMicroUsdPerSecond":80000,"audioCreditsPerSecond":25,"audioCostMicroUsdPerSecond":100000},"1080p":{"creditsPerSecond":20,"costMicroUsdPerSecond":80000,"audioCreditsPerSecond":30,"audioCostMicroUsdPerSecond":120000}},"endFrameParam":"last_frame","supportsNativeAudio":true,"supportsNegativePrompt":true,"maxInputChars":2500,"estimatedBytes":180000000,"resolution":"720p","supportedResolutions":["720p","1080p"],"syncSource":"provider_spec"}'::jsonb),
  ('video-veo-pro-8s', 2, true, true, 400, 'video', 'Veo 3.1 Studio (4s–8s · Cinema)', 'vertex', 'vertex/video/veo-3.1-generate-001', 'premium', 1600000, 165, '{"operation":"vertex_veo","providerModelId":"veo-3.1-generate-001","minReferences":0,"maxReferences":3,"supportedAspectRatios":["16:9","9:16"],"durationSeconds":8,"durationSpec":{"mode":"enum","allowedSeconds":[4,6,8],"minSeconds":4,"maxSeconds":8,"defaultSeconds":8,"wireType":"number","supportsAutoSplit":true},"creditsPerSecond":50,"costMicroUsdPerSecond":200000,"videoRateByResolution":{"720p":{"creditsPerSecond":50,"costMicroUsdPerSecond":200000,"audioCreditsPerSecond":98,"audioCostMicroUsdPerSecond":400000},"1080p":{"creditsPerSecond":50,"costMicroUsdPerSecond":200000,"audioCreditsPerSecond":98,"audioCostMicroUsdPerSecond":400000}},"endFrameParam":"last_frame","supportsNativeAudio":true,"supportsNegativePrompt":true,"maxInputChars":3000,"estimatedBytes":220000000,"resolution":"1080p","supportedResolutions":["720p","1080p"],"syncSource":"provider_spec"}'::jsonb),
  ('video-lipsync', 3, true, true, 70, 'video', 'ElevenLabs Lip Sync v1 (Per-Second)', 'elevenlabs', 'elevenlabs/lipsync/eleven_lipsync_v1', 'premium', 275000, 175, '{"operation":"lipsync","providerModelId":"eleven_lipsync_v1","minReferences":0,"maxReferences":0,"requiresVideoInput":true,"requiresAudioInput":true,"supportsAudioInput":true,"hiddenFromGenericPicker":true,"durationSeconds":5,"creditsPerSecond":14,"costMicroUsdPerSecond":55000,"minBillableSeconds":5,"supportsNegativePrompt":false,"maxInputChars":500,"estimatedBytes":120000000,"resolution":"720p","avatarMode":true,"syncSource":"provider_spec"}'::jsonb),
  ('llm-qwen-flash', 1, true, true, 1, 'llm', 'Qwen 3.8 Flash (Fast & Vision)', 'alibaba', 'alibaba/llm/qwen3.8-flash', 'draft', 2000, 205, '{"operation":"alibaba_llm","providerModelId":"qwen3.8-flash","supportsVision":true,"supportsStructuredOutput":true,"allowWelcomeCredits":true,"maxInputChars":32000,"maxOutputTokens":2500,"syncSource":"provider_spec"}'::jsonb),
  ('llm-gemini-flash-lite', 1, true, true, 2, 'llm', 'Gemini 3.5 Flash-Lite', 'vertex', 'vertex/llm/gemini-3.5-flash-lite', 'draft', 5000, 215, '{"operation":"vertex_llm","providerModelId":"gemini-3.5-flash-lite","supportsVision":true,"supportsStructuredOutput":true,"allowWelcomeCredits":true,"maxInputChars":32000,"maxOutputTokens":2500,"syncSource":"provider_spec"}'::jsonb),
  ('llm-qwen-plus', 1, true, true, 2, 'llm', 'Qwen 3.7 Plus (Balanced)', 'alibaba', 'alibaba/llm/qwen3.7-plus', 'standard', 5000, 225, '{"operation":"alibaba_llm","providerModelId":"qwen3.7-plus","supportsVision":true,"supportsStructuredOutput":true,"allowWelcomeCredits":true,"maxInputChars":32000,"maxOutputTokens":3000,"syncSource":"provider_spec"}'::jsonb),
  ('llm-gemini-flash', 2, true, true, 5, 'llm', 'Gemini 3.8 Flash (Multimodal QA)', 'vertex', 'vertex/llm/gemini-3.8-flash', 'standard', 18000, 235, '{"operation":"vertex_llm","providerModelId":"gemini-3.8-flash","supportsVision":true,"supportsStructuredOutput":true,"allowWelcomeCredits":true,"maxInputChars":48000,"maxOutputTokens":3500,"syncSource":"provider_spec"}'::jsonb),
  ('llm-qwen-max', 1, true, true, 4, 'llm', 'Qwen 4 Max (Flagship)', 'alibaba', 'alibaba/llm/qwen4-max', 'premium', 15000, 245, '{"operation":"alibaba_llm","providerModelId":"qwen4-max","supportsVision":true,"supportsStructuredOutput":true,"allowWelcomeCredits":true,"maxInputChars":48000,"maxOutputTokens":4000,"syncSource":"provider_spec"}'::jsonb),
  ('llm-gemini-pro', 2, true, true, 10, 'llm', 'Gemini 4 Neon (Studio Pro)', 'vertex', 'vertex/llm/gemini-4-neon', 'premium', 38000, 255, '{"operation":"vertex_llm","providerModelId":"gemini-4-neon","supportsVision":true,"supportsStructuredOutput":true,"allowWelcomeCredits":true,"maxInputChars":48000,"maxOutputTokens":4000,"syncSource":"provider_spec"}'::jsonb),
  ('voice-flash', 2, true, true, 21, 'audio', 'ElevenLabs v4 Turbo (Fast TTS)', 'elevenlabs', 'elevenlabs/tts/eleven_v4_turbo', 'draft', 84000, 305, '{"operation":"tts","providerModelId":"eleven_v4_turbo","audioCategory":"voice","minReferences":0,"maxReferences":0,"allowWelcomeCredits":true,"maxInputChars":4000,"estimatedBytes":15000000,"syncSource":"provider_spec"}'::jsonb),
  ('voice-en', 4, true, true, 42, 'audio', 'ElevenLabs Multilingual v2 (EN)', 'elevenlabs', 'elevenlabs/tts/eleven_multilingual_v2', 'standard', 168000, 310, '{"operation":"tts","providerModelId":"eleven_multilingual_v2","audioCategory":"voice","minReferences":0,"maxReferences":0,"allowWelcomeCredits":true,"language":"en","maxInputChars":4000,"estimatedBytes":20000000,"syncSource":"provider_spec"}'::jsonb),
  ('voice-id', 4, true, true, 42, 'audio', 'ElevenLabs Multilingual v2 (ID)', 'elevenlabs', 'elevenlabs/tts/eleven_multilingual_v2', 'standard', 168000, 320, '{"operation":"tts","providerModelId":"eleven_multilingual_v2","audioCategory":"voice","minReferences":0,"maxReferences":0,"allowWelcomeCredits":true,"language":"id","maxInputChars":4000,"estimatedBytes":20000000,"syncSource":"provider_spec"}'::jsonb),
  ('voice-v3', 2, true, true, 45, 'audio', 'ElevenLabs v4 Expressive TTS', 'elevenlabs', 'elevenlabs/tts/eleven_v4', 'premium', 168000, 325, '{"operation":"tts","providerModelId":"eleven_v4","audioCategory":"voice","minReferences":0,"maxReferences":0,"allowWelcomeCredits":true,"maxInputChars":4000,"estimatedBytes":20000000,"syncSource":"provider_spec"}'::jsonb),
  ('audio-dialogue', 2, true, true, 45, 'audio', 'ElevenLabs Multi-Speaker Dialogue', 'elevenlabs', 'elevenlabs/text-to-dialogue/eleven_v3', 'standard', 168000, 330, '{"operation":"dialogue","providerModelId":"eleven_v3","audioCategory":"dialogue","minReferences":0,"maxReferences":0,"allowWelcomeCredits":true,"maxInputChars":5000,"estimatedBytes":25000000,"syncSource":"provider_spec"}'::jsonb),
  ('audio-sfx', 2, true, true, 15, 'audio', 'ElevenLabs Sound Effects v3', 'elevenlabs', 'elevenlabs/sound-generation/eleven_text_to_sound_v3', 'standard', 60000, 335, '{"operation":"sfx","providerModelId":"eleven_text_to_sound_v3","audioCategory":"sfx","minReferences":0,"maxReferences":0,"allowWelcomeCredits":true,"durationSeconds":5,"durationSpec":{"mode":"range","minSeconds":1,"maxSeconds":30,"stepSeconds":1,"defaultSeconds":5,"wireType":"number","supportsAutoSplit":false},"supportsLoop":true,"maxInputChars":1000,"estimatedBytes":10000000,"syncSource":"provider_spec"}'::jsonb),
  ('audio-music', 2, true, true, 25, 'audio', 'ElevenLabs AI Music v2.5', 'elevenlabs', 'elevenlabs/music/music_v2_5', 'standard', 90000, 340, '{"operation":"music","providerModelId":"music_v2_5","audioCategory":"music","minReferences":0,"maxReferences":0,"allowWelcomeCredits":true,"durationSeconds":30,"durationSpec":{"mode":"range","minSeconds":5,"maxSeconds":180,"stepSeconds":5,"defaultSeconds":30,"wireType":"number","supportsAutoSplit":false},"creditsPerBlockSeconds":30,"supportsInstrumentalToggle":true,"maxInputChars":2000,"estimatedBytes":30000000,"syncSource":"provider_spec"}'::jsonb),
  ('audio-video-to-music', 2, true, true, 45, 'audio', 'ElevenLabs Video-to-Music Soundtrack', 'elevenlabs', 'elevenlabs/music/video-to-music', 'premium', 180000, 345, '{"operation":"video_to_music","providerModelId":"music_v2_5","audioCategory":"music","minReferences":0,"maxReferences":0,"requiresVideoInput":true,"hiddenFromGenericPicker":true,"creditsPerMinute":45,"maxInputChars":1000,"estimatedBytes":30000000,"syncSource":"provider_spec"}'::jsonb),
  ('audio-stem-separation', 2, true, true, 38, 'audio', 'ElevenLabs Music Stem Separation', 'elevenlabs', 'elevenlabs/music/stem-separation', 'standard', 150000, 350, '{"operation":"stem_separation","providerModelId":"six_stems_v1","audioCategory":"stems","stemVariations":["two_stems_v1","six_stems_v1"],"minReferences":0,"maxReferences":0,"requiresAudioInput":true,"supportsAudioInput":true,"hiddenFromGenericPicker":true,"creditsPerMinute":38,"maxInputChars":500,"estimatedBytes":30000000,"syncSource":"provider_spec"}'::jsonb),
  ('audio-scribe', 2, true, true, 6, 'audio', 'ElevenLabs Scribe v3 (AI Auto Caption)', 'elevenlabs', 'elevenlabs/speech-to-text/scribe_v3', 'standard', 20000, 355, '{"operation":"stt","providerModelId":"scribe_v3","minReferences":0,"maxReferences":0,"hiddenFromGenericPicker":true,"creditsPerMinute":6,"maxInputChars":0,"estimatedBytes":15000000,"syncSource":"provider_spec"}'::jsonb),
  ('audio-isolation', 2, true, true, 42, 'audio', 'ElevenLabs Audio Isolation (Voice Cleaner)', 'elevenlabs', 'elevenlabs/audio-isolation', 'standard', 168000, 360, '{"operation":"audio_isolation","audioCategory":"isolated","minReferences":0,"maxReferences":0,"requiresAudioInput":true,"supportsAudioInput":true,"hiddenFromGenericPicker":true,"creditsPerMinute":42,"maxInputChars":500,"estimatedBytes":25000000,"syncSource":"provider_spec"}'::jsonb),
  ('audio-voice-changer', 2, true, true, 42, 'audio', 'ElevenLabs Voice Changer v2 (STS)', 'elevenlabs', 'elevenlabs/speech-to-speech/eleven_voice_changer_v2', 'premium', 168000, 365, '{"operation":"voice_changer","providerModelId":"eleven_voice_changer_v2","audioCategory":"voice_change","minReferences":0,"maxReferences":0,"requiresAudioInput":true,"supportsAudioInput":true,"hiddenFromGenericPicker":true,"creditsPerMinute":42,"maxInputChars":500,"estimatedBytes":25000000,"syncSource":"provider_spec"}'::jsonb),
  ('audio-voice-design', 2, true, true, 62, 'audio', 'ElevenLabs Custom Voice Design v4', 'elevenlabs', 'elevenlabs/text-to-voice/design', 'premium', 250000, 370, '{"operation":"voice_design","providerModelId":"eleven_ttv_v4","audioCategory":"voice","minReferences":0,"maxReferences":0,"allowWelcomeCredits":true,"maxInputChars":1000,"estimatedBytes":15000000,"syncSource":"provider_spec"}'::jsonb),
  ('audio-dubbing', 2, true, true, 85, 'audio', 'ElevenLabs AI Audio Dubbing', 'elevenlabs', 'elevenlabs/dubbing', 'premium', 330000, 375, '{"operation":"dubbing","providerModelId":"dubbing_v1","audioCategory":"dub","minReferences":0,"maxReferences":0,"requiresAudioInput":true,"supportsAudioInput":true,"hiddenFromGenericPicker":true,"creditsPerMinute":85,"maxInputChars":500,"estimatedBytes":30000000,"syncSource":"provider_spec"}'::jsonb),
  ('image-nexabot-muse2', 1, true, true, 3, 'image', 'NexaVids 2.0 Image (Muse 2)', 'nexabot', 'nexabot/premium/nexavids-img', 'standard', 7000, 70, '{"operation":"nexabot_premium_image","providerModelId":"nexavids","minReferences":0,"maxReferences":10,"supportedAspectRatios":["1:1","16:9","9:16","4:3","3:4"],"supportsNegativePrompt":false,"allowWelcomeCredits":true,"maxInputChars":3500,"estimatedBytes":8000000,"resolution":"2K","supportedResolutions":["2K"],"syncSource":"provider_spec"}'::jsonb),
  ('video-nexabot-omni', 1, true, true, 6, 'video', 'NexaBot Omni Flash 1.2 (3–15s)', 'nexabot', 'nexabot/api/omni_flash', 'draft', 20000, 140, '{"operation":"nexabot_omni_video","providerModelId":"omni_flash","minReferences":0,"maxReferences":5,"supportedAspectRatios":["16:9","9:16"],"durationSeconds":8,"durationSpec":{"mode":"range","minSeconds":3,"maxSeconds":15,"stepSeconds":1,"defaultSeconds":8,"wireType":"number","supportsAutoSplit":true},"flatPerGeneration":true,"supportsVideoReference":true,"supportsNativeAudio":true,"supportsNegativePrompt":false,"allowWelcomeCredits":true,"maxInputChars":2500,"estimatedBytes":120000000,"resolution":"720p","supportedResolutions":["720p","1080p"],"syncSource":"provider_spec"}'::jsonb),
  ('video-nexabot-muse2', 1, true, true, 10, 'video', 'NexaVids 2.0 · Muse 2 (4–30s)', 'nexabot', 'nexabot/premium/nexavids', 'standard', 32000, 145, '{"operation":"nexabot_premium_video","providerModelId":"nexavids","minReferences":0,"maxReferences":14,"supportedAspectRatios":["16:9","9:16","1:1","4:3","3:4"],"durationSeconds":10,"durationSpec":{"mode":"range","minSeconds":4,"maxSeconds":30,"stepSeconds":1,"defaultSeconds":10,"wireType":"number","supportsAutoSplit":true},"flatPerGeneration":true,"endFrameParam":"end_image","supportsVideoReference":true,"supportsNativeAudio":true,"supportsNegativePrompt":false,"allowWelcomeCredits":true,"maxInputChars":3500,"estimatedBytes":160000000,"resolution":"720p","supportedResolutions":["720p","1080p"],"syncSource":"provider_spec"}'::jsonb),
  ('llm-nexabot-chat', 1, true, true, 1, 'llm', 'Nexa LLM (Text)', 'nexabot', 'nexabot/chat/nexa-llm', 'draft', 2000, 260, '{"operation":"nexabot_llm","providerModelId":"nexa-llm","supportsVision":false,"supportsStructuredOutput":true,"allowWelcomeCredits":true,"maxInputChars":12000,"maxOutputTokens":2500,"syncSource":"provider_spec"}'::jsonb),
  ('voice-nexabot', 1, true, true, 2, 'audio', 'NexaBot Voice (ElevenLabs v4)', 'nexabot', 'nexabot/voice/eleven_v4', 'draft', 2000, 380, '{"operation":"nexabot_voice","providerModelId":"eleven_v4","audioCategory":"voice","minReferences":0,"maxReferences":0,"allowWelcomeCredits":true,"maxInputChars":4000,"estimatedBytes":15000000,"syncSource":"provider_spec"}'::jsonb),
  ('audio-nexabot-sfx', 1, true, true, 2, 'audio', 'NexaBot Sound Effects v3', 'nexabot', 'nexabot/sound-effect/eleven_v3', 'draft', 2000, 385, '{"operation":"nexabot_sfx","providerModelId":"eleven_text_to_sound_v3","audioCategory":"sfx","minReferences":0,"maxReferences":0,"allowWelcomeCredits":true,"durationSeconds":5,"durationSpec":{"mode":"range","minSeconds":1,"maxSeconds":22,"stepSeconds":1,"defaultSeconds":5,"wireType":"number","supportsAutoSplit":false},"supportsLoop":true,"maxInputChars":500,"estimatedBytes":10000000,"syncSource":"provider_spec"}'::jsonb),
  ('audio-nexabot-music', 1, true, true, 4, 'audio', 'NexaBot AI Music', 'nexabot', 'nexabot/api/music', 'draft', 10000, 390, '{"operation":"nexabot_music","providerModelId":"music","audioCategory":"music","minReferences":0,"maxReferences":0,"allowWelcomeCredits":true,"maxInputChars":1500,"estimatedBytes":25000000,"syncSource":"provider_spec"}'::jsonb)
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
DELETE FROM "character_reference_slots" WHERE "slot" NOT IN ('masterSheet', 'accessoriesSheet');
--> statement-breakpoint
ALTER TABLE "character_reference_slots" DROP CONSTRAINT IF EXISTS "character_reference_slots_slot_check";
--> statement-breakpoint
ALTER TABLE "character_reference_slots" ADD CONSTRAINT "character_reference_slots_slot_check" CHECK ("slot" IN ('masterSheet', 'accessoriesSheet'));
