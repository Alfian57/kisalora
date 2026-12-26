ALTER TABLE "generation_quotes" DROP CONSTRAINT IF EXISTS "generation_quotes_provider_mode_check";
--> statement-breakpoint
ALTER TABLE "generation_quotes" ADD CONSTRAINT "generation_quotes_provider_mode_check" CHECK ("provider_mode" IN ('mock', 'fal', 'openrouter', 'direct'));
--> statement-breakpoint
ALTER TABLE "generation_quotes" ADD COLUMN "duration_seconds" integer;
--> statement-breakpoint
ALTER TABLE "generation_quotes" ADD COLUMN "end_reference_id" uuid REFERENCES "public"."stored_images"("id") ON DELETE set null;
--> statement-breakpoint
ALTER TABLE "generation_quotes" ADD COLUMN "audio_reference_id" uuid REFERENCES "public"."stored_images"("id") ON DELETE set null;
--> statement-breakpoint
ALTER TABLE "generation_model_catalog" ADD COLUMN "last_synced_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "generation_model_catalog" ADD COLUMN "synced_unit_price_micro_usd" bigint;
--> statement-breakpoint
ALTER TABLE "generation_model_catalog" ADD COLUMN "price_drift_status" varchar(16) DEFAULT 'ok' NOT NULL;
--> statement-breakpoint
ALTER TABLE "generation_model_catalog" ADD CONSTRAINT "generation_model_catalog_drift_check" CHECK ("price_drift_status" IN ('ok', 'warning', 'exceeded'));
--> statement-breakpoint
CREATE TABLE "asset_dependencies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"universe_id" uuid NOT NULL,
	"source_asset_id" uuid NOT NULL,
	"target_asset_id" uuid NOT NULL,
	"relation" varchar(32) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "asset_dependencies_distinct_check" CHECK ("asset_dependencies"."source_asset_id" <> "asset_dependencies"."target_asset_id"),
	CONSTRAINT "asset_dependencies_relation_check" CHECK ("asset_dependencies"."relation" IN ('reference_to_output', 'video_to_tail_frame', 'clip_to_render', 'video_to_lipsync', 'audio_to_lipsync'))
);
--> statement-breakpoint
CREATE TABLE "export_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_user_id" uuid NOT NULL,
	"universe_id" uuid,
	"kind" varchar(24) NOT NULL,
	"status" varchar(16) DEFAULT 'QUEUED' NOT NULL,
	"idempotency_key" varchar(128) NOT NULL,
	"spec" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"storage_key" varchar(240),
	"file_name" varchar(180),
	"bytes" bigint,
	"sha256" varchar(64),
	"attempts" integer DEFAULT 0 NOT NULL,
	"attempt_token" uuid,
	"error_code" varchar(48),
	"expires_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "export_jobs_kind_check" CHECK ("export_jobs"."kind" IN ('portable_pack', 'assets_zip', 'account_export')),
	CONSTRAINT "export_jobs_status_check" CHECK ("export_jobs"."status" IN ('QUEUED', 'PROCESSING', 'COMPLETED', 'FAILED', 'EXPIRED')),
	CONSTRAINT "export_jobs_attempts_check" CHECK ("export_jobs"."attempts" >= 0)
);
--> statement-breakpoint
CREATE TABLE "marketplace_listings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"seller_user_id" uuid NOT NULL,
	"template_id" uuid NOT NULL,
	"slug" varchar(80) NOT NULL,
	"title" varchar(120) NOT NULL,
	"summary" varchar(1000) DEFAULT '' NOT NULL,
	"category" varchar(48) DEFAULT 'general' NOT NULL,
	"genre" varchar(80) DEFAULT '' NOT NULL,
	"price_credits" integer DEFAULT 0 NOT NULL,
	"status" varchar(24) DEFAULT 'PENDING_REVIEW' NOT NULL,
	"moderation_note" varchar(500),
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	"purchase_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "marketplace_listings_template_id_unique" UNIQUE("template_id"),
	CONSTRAINT "marketplace_listings_slug_unique" UNIQUE("slug"),
	CONSTRAINT "marketplace_listings_price_check" CHECK ("marketplace_listings"."price_credits" >= 0 AND "marketplace_listings"."price_credits" <= 2000),
	CONSTRAINT "marketplace_listings_status_check" CHECK ("marketplace_listings"."status" IN ('PENDING_REVIEW', 'APPROVED', 'REJECTED', 'UNPUBLISHED')),
	CONSTRAINT "marketplace_listings_title_check" CHECK (length(trim("marketplace_listings"."title")) > 0),
	CONSTRAINT "marketplace_listings_slug_check" CHECK ("marketplace_listings"."slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$')
);
--> statement-breakpoint
CREATE TABLE "marketplace_purchases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"listing_id" uuid NOT NULL,
	"buyer_user_id" uuid NOT NULL,
	"seller_user_id" uuid NOT NULL,
	"price_credits" integer NOT NULL,
	"seller_payout_credits" integer NOT NULL,
	"platform_fee_credits" integer NOT NULL,
	"idempotency_key" varchar(128) NOT NULL,
	"seller_grant_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "marketplace_purchases_distinct_users_check" CHECK ("marketplace_purchases"."buyer_user_id" <> "marketplace_purchases"."seller_user_id"),
	CONSTRAINT "marketplace_purchases_split_check" CHECK ("marketplace_purchases"."price_credits" >= 0 AND "marketplace_purchases"."seller_payout_credits" >= 0 AND "marketplace_purchases"."platform_fee_credits" >= 0 AND "marketplace_purchases"."seller_payout_credits" + "marketplace_purchases"."platform_fee_credits" = "marketplace_purchases"."price_credits")
);
--> statement-breakpoint
CREATE TABLE "organization_invitations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"email" varchar(320) NOT NULL,
	"role" varchar(16) NOT NULL,
	"token_hash" varchar(64) NOT NULL,
	"invited_by" uuid NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"accepted_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "organization_invitations_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "organization_invitations_role_check" CHECK ("organization_invitations"."role" IN ('admin', 'editor', 'reviewer')),
	CONSTRAINT "organization_invitations_expiry_check" CHECK ("organization_invitations"."expires_at" > "organization_invitations"."created_at")
);
--> statement-breakpoint
CREATE TABLE "organization_members" (
	"organization_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role" varchar(16) NOT NULL,
	"invited_by" uuid,
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "organization_members_pk" PRIMARY KEY("organization_id","user_id"),
	CONSTRAINT "organization_members_role_check" CHECK ("organization_members"."role" IN ('owner', 'admin', 'editor', 'reviewer'))
);
--> statement-breakpoint
CREATE TABLE "organizations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_user_id" uuid NOT NULL,
	"name" varchar(100) NOT NULL,
	"slug" varchar(64) NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "organizations_slug_unique" UNIQUE("slug"),
	CONSTRAINT "organizations_name_check" CHECK (length(trim("organizations"."name")) > 0),
	CONSTRAINT "organizations_slug_check" CHECK ("organizations"."slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$')
);
--> statement-breakpoint
CREATE TABLE "project_passes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_user_id" uuid NOT NULL,
	"universe_id" uuid NOT NULL,
	"payment_mode" varchar(16) DEFAULT 'mock' NOT NULL,
	"checkout_intent_id" uuid,
	"provider_payment_id" varchar(80),
	"tier" "plan_code" DEFAULT 'creator' NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_passes_checkout_intent_id_unique" UNIQUE("checkout_intent_id"),
	CONSTRAINT "project_passes_period_check" CHECK ("project_passes"."expires_at" > "project_passes"."starts_at"),
	CONSTRAINT "project_passes_mode_check" CHECK ("project_passes"."payment_mode" IN ('mock', 'test', 'live'))
);
--> statement-breakpoint
CREATE TABLE "voice_profile_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"profile_id" uuid NOT NULL,
	"version_no" integer NOT NULL,
	"provider_voice_id" varchar(80) NOT NULL,
	"language" varchar(35) DEFAULT 'en' NOT NULL,
	"style" varchar(80) DEFAULT 'neutral' NOT NULL,
	"pace" varchar(32) DEFAULT 'normal' NOT NULL,
	"pitch" varchar(32) DEFAULT 'normal' NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"sample_asset_id" uuid,
	"approved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "voice_profile_versions_version_check" CHECK ("voice_profile_versions"."version_no" > 0),
	CONSTRAINT "voice_profile_versions_pace_check" CHECK ("voice_profile_versions"."pace" IN ('slow', 'normal', 'fast')),
	CONSTRAINT "voice_profile_versions_pitch_check" CHECK ("voice_profile_versions"."pitch" IN ('low', 'normal', 'high'))
);
--> statement-breakpoint
CREATE TABLE "voice_profiles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"universe_id" uuid NOT NULL,
	"name" varchar(100) NOT NULL,
	"code" varchar(80) NOT NULL,
	"active_version_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "voice_profiles_name_check" CHECK (length(trim("voice_profiles"."name")) > 0 AND length(trim("voice_profiles"."code")) > 0)
);
--> statement-breakpoint
ALTER TABLE "characters" ADD COLUMN "voice_profile_id" uuid;--> statement-breakpoint
ALTER TABLE "checkout_intents" ADD COLUMN "target_universe_id" uuid;--> statement-breakpoint
ALTER TABLE "dialogue_lines" ADD COLUMN "voice_profile_version_id" uuid;--> statement-breakpoint
ALTER TABLE "generation_quotes" ADD COLUMN "video_reference_id" uuid;--> statement-breakpoint
ALTER TABLE "universes" ADD COLUMN "organization_id" uuid;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "onboarding_completed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "onboarding_goal" varchar(32);--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "asset_dependencies" ADD CONSTRAINT "asset_dependencies_universe_id_universes_id_fk" FOREIGN KEY ("universe_id") REFERENCES "public"."universes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset_dependencies" ADD CONSTRAINT "asset_dependencies_source_asset_id_stored_images_id_fk" FOREIGN KEY ("source_asset_id") REFERENCES "public"."stored_images"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset_dependencies" ADD CONSTRAINT "asset_dependencies_target_asset_id_stored_images_id_fk" FOREIGN KEY ("target_asset_id") REFERENCES "public"."stored_images"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "export_jobs" ADD CONSTRAINT "export_jobs_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "export_jobs" ADD CONSTRAINT "export_jobs_universe_id_universes_id_fk" FOREIGN KEY ("universe_id") REFERENCES "public"."universes"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketplace_listings" ADD CONSTRAINT "marketplace_listings_seller_user_id_users_id_fk" FOREIGN KEY ("seller_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketplace_listings" ADD CONSTRAINT "marketplace_listings_template_id_project_templates_id_fk" FOREIGN KEY ("template_id") REFERENCES "public"."project_templates"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketplace_listings" ADD CONSTRAINT "marketplace_listings_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketplace_purchases" ADD CONSTRAINT "marketplace_purchases_listing_id_marketplace_listings_id_fk" FOREIGN KEY ("listing_id") REFERENCES "public"."marketplace_listings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketplace_purchases" ADD CONSTRAINT "marketplace_purchases_buyer_user_id_users_id_fk" FOREIGN KEY ("buyer_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketplace_purchases" ADD CONSTRAINT "marketplace_purchases_seller_user_id_users_id_fk" FOREIGN KEY ("seller_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketplace_purchases" ADD CONSTRAINT "marketplace_purchases_seller_grant_id_credit_grants_id_fk" FOREIGN KEY ("seller_grant_id") REFERENCES "public"."credit_grants"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organization_invitations" ADD CONSTRAINT "organization_invitations_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organization_invitations" ADD CONSTRAINT "organization_invitations_invited_by_users_id_fk" FOREIGN KEY ("invited_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organization_members" ADD CONSTRAINT "organization_members_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organization_members" ADD CONSTRAINT "organization_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organization_members" ADD CONSTRAINT "organization_members_invited_by_users_id_fk" FOREIGN KEY ("invited_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_passes" ADD CONSTRAINT "project_passes_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_passes" ADD CONSTRAINT "project_passes_universe_id_universes_id_fk" FOREIGN KEY ("universe_id") REFERENCES "public"."universes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_passes" ADD CONSTRAINT "project_passes_checkout_intent_id_checkout_intents_id_fk" FOREIGN KEY ("checkout_intent_id") REFERENCES "public"."checkout_intents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voice_profile_versions" ADD CONSTRAINT "voice_profile_versions_profile_id_voice_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."voice_profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voice_profile_versions" ADD CONSTRAINT "voice_profile_versions_sample_asset_id_stored_images_id_fk" FOREIGN KEY ("sample_asset_id") REFERENCES "public"."stored_images"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voice_profiles" ADD CONSTRAINT "voice_profiles_universe_id_universes_id_fk" FOREIGN KEY ("universe_id") REFERENCES "public"."universes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "asset_dependencies_unique_idx" ON "asset_dependencies" USING btree ("source_asset_id","target_asset_id","relation");--> statement-breakpoint
CREATE INDEX "asset_dependencies_source_idx" ON "asset_dependencies" USING btree ("source_asset_id");--> statement-breakpoint
CREATE INDEX "asset_dependencies_target_idx" ON "asset_dependencies" USING btree ("target_asset_id");--> statement-breakpoint
CREATE INDEX "asset_dependencies_universe_idx" ON "asset_dependencies" USING btree ("universe_id");--> statement-breakpoint
CREATE UNIQUE INDEX "export_jobs_owner_key" ON "export_jobs" USING btree ("owner_user_id","idempotency_key");--> statement-breakpoint
CREATE INDEX "export_jobs_owner_created_idx" ON "export_jobs" USING btree ("owner_user_id","created_at");--> statement-breakpoint
CREATE INDEX "export_jobs_status_created_idx" ON "export_jobs" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "marketplace_listings_status_cat_idx" ON "marketplace_listings" USING btree ("status","category","created_at");--> statement-breakpoint
CREATE INDEX "marketplace_listings_seller_idx" ON "marketplace_listings" USING btree ("seller_user_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "marketplace_purchases_listing_buyer_idx" ON "marketplace_purchases" USING btree ("listing_id","buyer_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "marketplace_purchases_buyer_key_idx" ON "marketplace_purchases" USING btree ("buyer_user_id","idempotency_key");--> statement-breakpoint
CREATE INDEX "marketplace_purchases_seller_idx" ON "marketplace_purchases" USING btree ("seller_user_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "organization_invitations_active_email" ON "organization_invitations" USING btree ("organization_id","email") WHERE "organization_invitations"."accepted_at" IS NULL AND "organization_invitations"."revoked_at" IS NULL;--> statement-breakpoint
CREATE INDEX "organization_invitations_org_idx" ON "organization_invitations" USING btree ("organization_id","created_at");--> statement-breakpoint
CREATE INDEX "organization_members_user_idx" ON "organization_members" USING btree ("user_id","organization_id");--> statement-breakpoint
CREATE INDEX "organizations_owner_idx" ON "organizations" USING btree ("owner_user_id","created_at");--> statement-breakpoint
CREATE INDEX "project_passes_owner_universe_idx" ON "project_passes" USING btree ("owner_user_id","universe_id","payment_mode","expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "project_passes_provider_payment_idx" ON "project_passes" USING btree ("payment_mode","provider_payment_id") WHERE "project_passes"."provider_payment_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "voice_profile_versions_number_idx" ON "voice_profile_versions" USING btree ("profile_id","version_no");--> statement-breakpoint
CREATE UNIQUE INDEX "voice_profiles_universe_code_idx" ON "voice_profiles" USING btree ("universe_id","code");--> statement-breakpoint
CREATE INDEX "voice_profiles_universe_created_idx" ON "voice_profiles" USING btree ("universe_id","created_at");--> statement-breakpoint
ALTER TABLE "characters" ADD CONSTRAINT "characters_voice_profile_id_voice_profiles_id_fk" FOREIGN KEY ("voice_profile_id") REFERENCES "public"."voice_profiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checkout_intents" ADD CONSTRAINT "checkout_intents_target_universe_id_universes_id_fk" FOREIGN KEY ("target_universe_id") REFERENCES "public"."universes"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dialogue_lines" ADD CONSTRAINT "dialogue_lines_voice_profile_version_id_voice_profile_versions_id_fk" FOREIGN KEY ("voice_profile_version_id") REFERENCES "public"."voice_profile_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "generation_quotes" ADD CONSTRAINT "generation_quotes_video_reference_id_stored_images_id_fk" FOREIGN KEY ("video_reference_id") REFERENCES "public"."stored_images"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "universes" ADD CONSTRAINT "universes_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "universes_organization_idx" ON "universes" USING btree ("organization_id");--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_onboarding_goal_check" CHECK ("users"."onboarding_goal" IS NULL OR "users"."onboarding_goal" IN ('story', 'short_video', 'characters'));
--> statement-breakpoint
ALTER TABLE "generation_jobs" ADD COLUMN "result" jsonb;--> statement-breakpoint
ALTER TABLE "generation_quotes" ADD COLUMN "task_input" jsonb;