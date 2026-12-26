ALTER TABLE "users" ADD COLUMN "must_change_password" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
CREATE TABLE "generation_model_catalog" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" varchar(40) NOT NULL,
	"version" integer NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"credits" integer NOT NULL,
	"kind" varchar(16) DEFAULT 'image' NOT NULL,
	"display_name" varchar(80) DEFAULT '' NOT NULL,
	"provider" varchar(24) DEFAULT 'fal' NOT NULL,
	"endpoint" varchar(160) DEFAULT '' NOT NULL,
	"tier" varchar(16) DEFAULT 'standard' NOT NULL,
	"estimated_cost_micro_usd" bigint DEFAULT 0 NOT NULL,
	"capabilities" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"sort_order" integer DEFAULT 100 NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "generation_model_catalog_version_check" CHECK ("version" > 0 AND "credits" > 0),
	CONSTRAINT "generation_model_catalog_kind_check" CHECK ("kind" IN ('image', 'video', 'llm', 'audio')),
	CONSTRAINT "generation_model_catalog_tier_check" CHECK ("tier" IN ('draft', 'standard', 'premium')),
	CONSTRAINT "generation_model_catalog_cost_check" CHECK ("estimated_cost_micro_usd" >= 0)
);
--> statement-breakpoint
ALTER TABLE "generation_model_catalog" ADD CONSTRAINT "generation_model_catalog_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "generation_model_catalog_version_idx" ON "generation_model_catalog" USING btree ("code", "version");--> statement-breakpoint
CREATE UNIQUE INDEX "generation_model_catalog_active_idx" ON "generation_model_catalog" USING btree ("code") WHERE "active";--> statement-breakpoint
CREATE TABLE "system_heartbeats" (
	"process" varchar(32) PRIMARY KEY NOT NULL,
	"last_seen_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
INSERT INTO "generation_model_catalog" ("code", "version", "credits", "kind", "display_name", "provider", "endpoint", "tier", "estimated_cost_micro_usd", "sort_order", "capabilities") VALUES
	('image-draft', 1, 2, 'image', 'FLUX.1 Schnell (Draft)', 'fal', 'fal-ai/flux/schnell', 'draft', 3000, 10, '{"minReferences":0,"maxReferences":0,"supportedAspectRatios":["1:1","16:9","9:16","4:3","3:4"],"supportsNegativePrompt":false,"maxInputChars":2000,"estimatedBytes":2500000,"resolution":"1MP"}'::jsonb),
	('image-gpt-mini', 1, 6, 'image', 'GPT Image 1 Mini', 'fal', 'fal-ai/gpt-image-1-mini', 'draft', 20000, 20, '{"minReferences":0,"maxReferences":2,"supportedAspectRatios":["1:1","16:9","9:16"],"supportsNegativePrompt":false,"maxInputChars":2000,"estimatedBytes":4000000,"resolution":"1K"}'::jsonb),
	('image-reference', 1, 10, 'image', 'Nano Banana Edit', 'fal', 'fal-ai/nano-banana/edit', 'standard', 39800, 30, '{"minReferences":1,"maxReferences":6,"supportedAspectRatios":["1:1","16:9","9:16","4:3","3:4"],"supportsNegativePrompt":false,"maxInputChars":2500,"estimatedBytes":4500000,"resolution":"1K"}'::jsonb),
	('image-gpt-1-5', 1, 20, 'image', 'GPT Image 1.5', 'fal', 'fal-ai/gpt-image-1.5', 'premium', 70000, 40, '{"minReferences":0,"maxReferences":6,"supportedAspectRatios":["1:1","16:9","9:16","4:3","3:4"],"supportsNegativePrompt":false,"maxInputChars":3000,"estimatedBytes":12000000,"resolution":"1.5K"}'::jsonb),
	('image-premium', 1, 20, 'image', 'Nano Banana 2 Pro', 'fal', 'fal-ai/nano-banana-2/edit', 'premium', 80000, 50, '{"minReferences":1,"maxReferences":6,"supportedAspectRatios":["1:1","16:9","9:16","4:3","3:4"],"supportsNegativePrompt":false,"maxInputChars":3000,"estimatedBytes":12000000,"resolution":"1K"}'::jsonb),
	('video-seedance-lite-5s', 1, 25, 'video', 'Seedance 1.0 Lite (5s · 480p)', 'fal', 'fal-ai/bytedance/seedance/v1/lite/image-to-video', 'draft', 100000, 110, '{"minReferences":1,"maxReferences":1,"durationSeconds":5,"supportsNegativePrompt":false,"maxInputChars":2000,"estimatedBytes":60000000,"resolution":"480p"}'::jsonb),
	('video-5s', 2, 50, 'video', 'Kling 2.5 Turbo Standard (5s)', 'fal', 'fal-ai/kling-video/v2.5-turbo/standard/image-to-video', 'standard', 210000, 120, '{"minReferences":1,"maxReferences":1,"durationSeconds":5,"supportsNegativePrompt":true,"maxInputChars":2500,"estimatedBytes":100000000,"resolution":"720p"}'::jsonb),
	('video-10s', 2, 100, 'video', 'Kling 2.5 Turbo Standard (10s)', 'fal', 'fal-ai/kling-video/v2.5-turbo/standard/image-to-video', 'standard', 420000, 130, '{"minReferences":1,"maxReferences":1,"durationSeconds":10,"supportsNegativePrompt":true,"maxInputChars":2500,"estimatedBytes":180000000,"resolution":"720p"}'::jsonb),
	('video-seedance-pro-5s', 1, 75, 'video', 'Seedance Pro (5s · 720p)', 'fal', 'fal-ai/bytedance/seedance/v1/pro/image-to-video', 'premium', 300000, 140, '{"minReferences":1,"maxReferences":1,"durationSeconds":5,"supportsNegativePrompt":false,"maxInputChars":2500,"estimatedBytes":120000000,"resolution":"720p"}'::jsonb),
	('video-omni-5s', 1, 130, 'video', 'OmniHuman v2 Avatar (5s)', 'fal', 'fal-ai/bytedance/omnihuman/v2', 'premium', 525000, 150, '{"minReferences":1,"maxReferences":1,"durationSeconds":5,"supportsNegativePrompt":false,"maxInputChars":2000,"estimatedBytes":120000000,"resolution":"720p","avatarMode":true}'::jsonb),
	('video-premium-5s', 1, 100, 'video', 'Kling 3.0 Standard (5s)', 'fal', 'fal-ai/kling-video/v3/standard/image-to-video', 'premium', 420000, 160, '{"minReferences":1,"maxReferences":1,"durationSeconds":5,"supportsNegativePrompt":true,"maxInputChars":2500,"estimatedBytes":100000000,"resolution":"1080p"}'::jsonb),
	('video-premium-10s', 1, 200, 'video', 'Kling 3.0 Standard (10s)', 'fal', 'fal-ai/kling-video/v3/standard/image-to-video', 'premium', 840000, 170, '{"minReferences":1,"maxReferences":1,"durationSeconds":10,"supportsNegativePrompt":true,"maxInputChars":2500,"estimatedBytes":180000000,"resolution":"1080p"}'::jsonb),
	('llm-deepseek-v3', 1, 1, 'llm', 'DeepSeek V3', 'openrouter', 'deepseek/deepseek-chat-v3', 'draft', 3300, 210, '{"maxInputChars":24000,"maxOutputTokens":2048}'::jsonb),
	('llm-gemini-flash', 1, 2, 'llm', 'Gemini 2.5 Flash', 'openrouter', 'google/gemini-2.5-flash', 'draft', 6200, 220, '{"maxInputChars":32000,"maxOutputTokens":2500}'::jsonb),
	('llm-gpt-mini', 1, 2, 'llm', 'GPT-5 Mini', 'openrouter', 'openai/gpt-5-mini', 'standard', 5000, 230, '{"maxInputChars":32000,"maxOutputTokens":2500}'::jsonb),
	('llm-claude-haiku', 1, 4, 'llm', 'Claude Haiku 4.5', 'openrouter', 'anthropic/claude-haiku-4.5', 'standard', 14000, 240, '{"maxInputChars":32000,"maxOutputTokens":2500}'::jsonb),
	('llm-gemini-pro', 1, 8, 'llm', 'Gemini 2.5 Pro', 'openrouter', 'google/gemini-2.5-pro', 'premium', 32000, 250, '{"maxInputChars":48000,"maxOutputTokens":3500}'::jsonb),
	('llm-gpt-flagship', 1, 8, 'llm', 'GPT-4o / GPT-5', 'openrouter', 'openai/gpt-4o', 'premium', 30000, 260, '{"maxInputChars":48000,"maxOutputTokens":3500}'::jsonb),
	('llm-claude-sonnet', 1, 11, 'llm', 'Claude Sonnet 4.5', 'openrouter', 'anthropic/claude-sonnet-4.5', 'premium', 42000, 270, '{"maxInputChars":48000,"maxOutputTokens":4000}'::jsonb),
	('voice-en', 2, 25, 'audio', 'ElevenLabs Multilingual v2 (EN)', 'fal', 'fal-ai/elevenlabs/tts/multilingual-v2', 'standard', 100000, 310, '{"minReferences":0,"maxReferences":0,"language":"en","maxInputChars":4000,"estimatedBytes":20000000}'::jsonb),
	('voice-id', 2, 25, 'audio', 'ElevenLabs Multilingual v2 (ID)', 'fal', 'fal-ai/elevenlabs/tts/multilingual-v2', 'standard', 100000, 320, '{"minReferences":0,"maxReferences":0,"language":"id","maxInputChars":4000,"estimatedBytes":20000000}'::jsonb),
	('audio-whisper', 1, 5, 'audio', 'Whisper Large v3 (AI Auto Caption)', 'fal', 'fal-ai/whisper', 'standard', 10000, 330, '{"minReferences":0,"maxReferences":0,"maxInputChars":0,"estimatedBytes":15000000}'::jsonb);
--> statement-breakpoint
CREATE TABLE "payment_webhook_failures" (
	"event_id" varchar(128) PRIMARY KEY NOT NULL,
	"payment_mode" varchar(8) NOT NULL,
	"failure_code" varchar(48) NOT NULL,
	"attempts" integer DEFAULT 1 NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_webhook_failures_mode_check" CHECK ("payment_mode" IN ('test', 'live')),
	CONSTRAINT "payment_webhook_failures_attempts_check" CHECK ("attempts" > 0)
);
--> statement-breakpoint
CREATE INDEX "payment_webhook_failures_last_seen_idx" ON "payment_webhook_failures" USING btree ("last_seen_at");
--> statement-breakpoint
ALTER TABLE "universes" ADD COLUMN "creative_config" jsonb DEFAULT '{}'::jsonb NOT NULL;
--> statement-breakpoint
ALTER TABLE "characters" ADD COLUMN "persona" jsonb DEFAULT '{}'::jsonb NOT NULL;
--> statement-breakpoint
ALTER TABLE "characters" ADD COLUMN "persona_revision" integer DEFAULT 1 NOT NULL;
--> statement-breakpoint
ALTER TABLE "characters" ADD COLUMN "graph_x" integer;
--> statement-breakpoint
ALTER TABLE "characters" ADD COLUMN "graph_y" integer;
--> statement-breakpoint
ALTER TABLE "characters" ADD CONSTRAINT "characters_persona_revision_check" CHECK ("persona_revision" > 0);
--> statement-breakpoint
CREATE TABLE "character_relationships" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"universe_id" uuid NOT NULL,
	"source_character_id" uuid NOT NULL,
	"target_character_id" uuid NOT NULL,
	"label" varchar(80) NOT NULL,
	"reverse_label" varchar(80) DEFAULT '' NOT NULL,
	"category" varchar(48) DEFAULT 'other' NOT NULL,
	"direction" varchar(16) DEFAULT 'mutual' NOT NULL,
	"status" varchar(32) DEFAULT 'active' NOT NULL,
	"strength" integer DEFAULT 3 NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"story_links" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "character_relationships_distinct_check" CHECK ("source_character_id" <> "target_character_id"),
	CONSTRAINT "character_relationships_label_check" CHECK (length(trim("label")) > 0),
	CONSTRAINT "character_relationships_category_check" CHECK (length(trim("category")) > 0),
	CONSTRAINT "character_relationships_direction_check" CHECK ("direction" IN ('oneWay', 'mutual')),
	CONSTRAINT "character_relationships_status_check" CHECK (length(trim("status")) > 0),
	CONSTRAINT "character_relationships_strength_check" CHECK ("strength" BETWEEN 1 AND 5),
	CONSTRAINT "character_relationships_revision_check" CHECK ("revision" > 0)
);
--> statement-breakpoint
ALTER TABLE "character_relationships" ADD CONSTRAINT "character_relationships_universe_id_universes_id_fk" FOREIGN KEY ("universe_id") REFERENCES "public"."universes"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "character_relationships" ADD CONSTRAINT "character_relationships_source_character_id_characters_id_fk" FOREIGN KEY ("source_character_id") REFERENCES "public"."characters"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "character_relationships" ADD CONSTRAINT "character_relationships_target_character_id_characters_id_fk" FOREIGN KEY ("target_character_id") REFERENCES "public"."characters"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "character_relationships_universe_idx" ON "character_relationships" USING btree ("universe_id");
--> statement-breakpoint
CREATE INDEX "character_relationships_source_idx" ON "character_relationships" USING btree ("source_character_id");
--> statement-breakpoint
CREATE INDEX "character_relationships_target_idx" ON "character_relationships" USING btree ("target_character_id");
--> statement-breakpoint
CREATE TABLE "project_templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_user_id" uuid,
	"scope" varchar(16) NOT NULL,
	"name" varchar(120) NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"genre" varchar(80) DEFAULT '' NOT NULL,
	"project_language" varchar(35) DEFAULT 'en' NOT NULL,
	"category" varchar(48) DEFAULT 'general' NOT NULL,
	"published" boolean DEFAULT true NOT NULL,
	"snapshot" jsonb NOT NULL,
	"stats" jsonb NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_templates_scope_owner_check" CHECK (("scope" = 'global' AND "owner_user_id" IS NULL) OR ("scope" = 'personal' AND "owner_user_id" IS NOT NULL)),
	CONSTRAINT "project_templates_name_check" CHECK (length(trim("name")) > 0),
	CONSTRAINT "project_templates_category_check" CHECK (length(trim("category")) > 0),
	CONSTRAINT "project_templates_revision_check" CHECK ("revision" > 0)
);
--> statement-breakpoint
ALTER TABLE "project_templates" ADD CONSTRAINT "project_templates_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "project_templates_owner_idx" ON "project_templates" USING btree ("owner_user_id", "created_at");
--> statement-breakpoint
CREATE INDEX "project_templates_scope_published_idx" ON "project_templates" USING btree ("scope", "published", "created_at");
--> statement-breakpoint
ALTER TABLE "locations" ADD COLUMN "place_profile" jsonb DEFAULT '{}'::jsonb NOT NULL;
--> statement-breakpoint
ALTER TABLE "locations" ADD COLUMN "place_revision" integer DEFAULT 1 NOT NULL;
--> statement-breakpoint
ALTER TABLE "locations" ADD COLUMN "map_x" integer;
--> statement-breakpoint
ALTER TABLE "locations" ADD COLUMN "map_y" integer;
--> statement-breakpoint
ALTER TABLE "locations" ADD CONSTRAINT "locations_place_revision_check" CHECK ("place_revision" > 0);
--> statement-breakpoint
CREATE TABLE "location_connections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"universe_id" uuid NOT NULL,
	"source_location_id" uuid NOT NULL,
	"target_location_id" uuid NOT NULL,
	"label" varchar(80) NOT NULL,
	"reverse_label" varchar(80) DEFAULT '' NOT NULL,
	"category" varchar(48) DEFAULT 'route' NOT NULL,
	"direction" varchar(16) DEFAULT 'mutual' NOT NULL,
	"status" varchar(32) DEFAULT 'open' NOT NULL,
	"travel_time" varchar(120) DEFAULT '' NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"story_links" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "location_connections_distinct_check" CHECK ("source_location_id" <> "target_location_id"),
	CONSTRAINT "location_connections_label_check" CHECK (length(trim("label")) > 0),
	CONSTRAINT "location_connections_category_check" CHECK (length(trim("category")) > 0),
	CONSTRAINT "location_connections_direction_check" CHECK ("direction" IN ('oneWay', 'mutual')),
	CONSTRAINT "location_connections_status_check" CHECK (length(trim("status")) > 0),
	CONSTRAINT "location_connections_revision_check" CHECK ("revision" > 0)
);
--> statement-breakpoint
ALTER TABLE "location_connections" ADD CONSTRAINT "location_connections_universe_id_universes_id_fk" FOREIGN KEY ("universe_id") REFERENCES "public"."universes"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "location_connections" ADD CONSTRAINT "location_connections_source_location_id_locations_id_fk" FOREIGN KEY ("source_location_id") REFERENCES "public"."locations"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "location_connections" ADD CONSTRAINT "location_connections_target_location_id_locations_id_fk" FOREIGN KEY ("target_location_id") REFERENCES "public"."locations"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "location_connections_universe_idx" ON "location_connections" USING btree ("universe_id");
--> statement-breakpoint
CREATE INDEX "location_connections_source_idx" ON "location_connections" USING btree ("source_location_id");
--> statement-breakpoint
CREATE INDEX "location_connections_target_idx" ON "location_connections" USING btree ("target_location_id");
--> statement-breakpoint
ALTER TABLE "world_records" ADD COLUMN "profile" jsonb DEFAULT '{}'::jsonb NOT NULL;
--> statement-breakpoint
ALTER TABLE "world_records" ADD COLUMN "profile_revision" integer DEFAULT 1 NOT NULL;
--> statement-breakpoint
ALTER TABLE "world_records" ADD CONSTRAINT "world_records_profile_revision_check" CHECK ("profile_revision" > 0);
--> statement-breakpoint
ALTER TABLE "generation_quotes" ADD COLUMN "compiled_prompt" text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE "generation_quotes" ADD COLUMN "negative_prompt" text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE "generation_quotes" ADD COLUMN "context_sources" jsonb DEFAULT '[]'::jsonb NOT NULL;
--> statement-breakpoint
ALTER TABLE "generation_quotes" ADD COLUMN "reference_ids" jsonb DEFAULT '[]'::jsonb NOT NULL;
--> statement-breakpoint
CREATE TABLE "vouchers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" varchar(32) NOT NULL UNIQUE,
	"name" varchar(120) NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"discount_type" varchar(24) NOT NULL,
	"percent_bps" integer,
	"fixed_amount_cents" integer,
	"max_discount_cents" integer,
	"min_purchase_cents" integer DEFAULT 0 NOT NULL,
	"applies_to" varchar(16) DEFAULT 'all' NOT NULL,
	"allowed_plan_codes" jsonb,
	"starts_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	"max_total_uses" integer,
	"max_uses_per_user" integer,
	"recurring_cycles" integer,
	"first_purchase_only" boolean DEFAULT false NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"dodo_discount_code" varchar(32),
	"dodo_discount_id" varchar(80),
	"created_by" uuid REFERENCES "public"."users"("id") ON DELETE set null,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vouchers_code_upper_check" CHECK ("code" = upper("code") AND length(trim("code")) >= 3),
	CONSTRAINT "vouchers_discount_type_check" CHECK ("discount_type" IN ('percentage', 'fixed', 'percentage_capped')),
	CONSTRAINT "vouchers_applies_to_check" CHECK ("applies_to" IN ('all', 'subscription', 'topup')),
	CONSTRAINT "vouchers_amounts_check" CHECK (
		"min_purchase_cents" >= 0
		AND ("percent_bps" IS NULL OR "percent_bps" BETWEEN 1 AND 10000)
		AND ("fixed_amount_cents" IS NULL OR "fixed_amount_cents" > 0)
		AND ("max_discount_cents" IS NULL OR "max_discount_cents" > 0)
		AND ("max_total_uses" IS NULL OR "max_total_uses" > 0)
		AND ("max_uses_per_user" IS NULL OR "max_uses_per_user" > 0)
		AND ("recurring_cycles" IS NULL OR "recurring_cycles" > 0)
	)
);
--> statement-breakpoint
ALTER TABLE "checkout_intents" ADD COLUMN "original_price_cents" integer;
--> statement-breakpoint
ALTER TABLE "checkout_intents" ADD COLUMN "discount_cents" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "checkout_intents" ADD COLUMN "voucher_id" uuid REFERENCES "public"."vouchers"("id") ON DELETE set null;
--> statement-breakpoint
ALTER TABLE "checkout_intents" ADD COLUMN "voucher_code" varchar(32);
--> statement-breakpoint
ALTER TABLE "checkout_intents" DROP CONSTRAINT IF EXISTS "checkout_intents_amounts";
--> statement-breakpoint
ALTER TABLE "checkout_intents" ADD CONSTRAINT "checkout_intents_amounts" CHECK ("price_cents" > 0 AND "credits" > 0 AND "discount_cents" >= 0);
--> statement-breakpoint
CREATE TABLE "voucher_redemptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"voucher_id" uuid NOT NULL REFERENCES "public"."vouchers"("id") ON DELETE cascade,
	"owner_user_id" uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE cascade,
	"checkout_intent_id" uuid NOT NULL UNIQUE REFERENCES "public"."checkout_intents"("id") ON DELETE cascade,
	"payment_mode" varchar(16) NOT NULL,
	"original_price_cents" integer NOT NULL,
	"discount_cents" integer NOT NULL,
	"final_price_cents" integer NOT NULL,
	"status" varchar(16) DEFAULT 'RESERVED' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "voucher_redemptions_status_check" CHECK ("status" IN ('RESERVED', 'REDEEMED', 'RELEASED'))
);
--> statement-breakpoint
CREATE INDEX "voucher_redemptions_voucher_status_idx" ON "voucher_redemptions" USING btree ("voucher_id", "status");
--> statement-breakpoint
CREATE INDEX "voucher_redemptions_owner_voucher_idx" ON "voucher_redemptions" USING btree ("owner_user_id", "voucher_id", "status");
--> statement-breakpoint
CREATE TABLE "mcp_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE cascade,
	"name" varchar(80) NOT NULL,
	"token_prefix" varchar(16) NOT NULL,
	"token_hash" varchar(64) NOT NULL UNIQUE,
	"encrypted_token" text,
	"scopes" jsonb DEFAULT '["read"]'::jsonb NOT NULL,
	"expires_at" timestamp with time zone,
	"last_used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "mcp_tokens_user_idx" ON "mcp_tokens" USING btree ("user_id", "created_at");
--> statement-breakpoint
CREATE TABLE "app_settings" (
	"key" varchar(64) PRIMARY KEY NOT NULL,
	"value" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"updated_by" uuid REFERENCES "public"."users"("id") ON DELETE set null,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
INSERT INTO "app_settings" ("key", "value") VALUES
	('support_chat', '{"mode":"catalog","modelCode":"llm-deepseek-v3","customModelEndpoint":null,"maxOutputTokens":450,"temperature":0.2}'::jsonb)
ON CONFLICT ("key") DO NOTHING;
--> statement-breakpoint
CREATE TABLE "support_chat_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_token_hash" varchar(64) UNIQUE,
	"user_id" uuid REFERENCES "public"."users"("id") ON DELETE set null,
	"visitor_hash" varchar(32) DEFAULT '' NOT NULL,
	"locale" varchar(8) DEFAULT 'en' NOT NULL,
	"message_count" integer DEFAULT 0 NOT NULL,
	"blocked_count" integer DEFAULT 0 NOT NULL,
	"last_model_used" varchar(120) DEFAULT 'rag-local' NOT NULL,
	"archived_at" timestamp with time zone,
	"last_message_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "support_chat_sessions_user_active_idx" ON "support_chat_sessions" USING btree ("user_id", "archived_at", "last_message_at");
--> statement-breakpoint
CREATE INDEX "support_chat_sessions_last_msg_idx" ON "support_chat_sessions" USING btree ("last_message_at");
--> statement-breakpoint
CREATE TABLE "support_chat_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL REFERENCES "public"."support_chat_sessions"("id") ON DELETE cascade,
	"role" varchar(16) NOT NULL,
	"content" text NOT NULL,
	"detected_locale" varchar(8) DEFAULT 'en' NOT NULL,
	"status" varchar(24) DEFAULT 'answered' NOT NULL,
	"response_mode" varchar(16) DEFAULT 'mock' NOT NULL,
	"model_used" varchar(120) DEFAULT 'rag-local' NOT NULL,
	"sources" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"latency_ms" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "support_chat_messages_role_check" CHECK ("role" IN ('user', 'assistant'))
);
--> statement-breakpoint
CREATE INDEX "support_chat_messages_session_created_idx" ON "support_chat_messages" USING btree ("session_id", "created_at");
--> statement-breakpoint
CREATE INDEX "support_chat_messages_status_created_idx" ON "support_chat_messages" USING btree ("status", "created_at");
--> statement-breakpoint
CREATE TABLE "support_tickets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ticket_number" varchar(24) NOT NULL UNIQUE,
	"user_id" uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE cascade,
	"subject" varchar(160) NOT NULL,
	"category" varchar(32) DEFAULT 'general' NOT NULL,
	"priority" varchar(16) DEFAULT 'normal' NOT NULL,
	"status" varchar(24) DEFAULT 'open' NOT NULL,
	"assigned_admin_id" uuid REFERENCES "public"."users"("id") ON DELETE set null,
	"last_reply_role" varchar(16) DEFAULT 'user' NOT NULL,
	"message_count" integer DEFAULT 1 NOT NULL,
	"last_message_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "support_tickets_subject_check" CHECK (length(trim("subject")) > 0),
	CONSTRAINT "support_tickets_category_check" CHECK ("category" IN ('general', 'billing', 'technical', 'account', 'feature')),
	CONSTRAINT "support_tickets_priority_check" CHECK ("priority" IN ('low', 'normal', 'high', 'urgent')),
	CONSTRAINT "support_tickets_status_check" CHECK ("status" IN ('open', 'in_progress', 'waiting_user', 'resolved', 'closed')),
	CONSTRAINT "support_tickets_last_reply_role_check" CHECK ("last_reply_role" IN ('user', 'admin'))
);
--> statement-breakpoint
CREATE INDEX "support_tickets_user_last_msg_idx" ON "support_tickets" USING btree ("user_id", "last_message_at");
--> statement-breakpoint
CREATE INDEX "support_tickets_status_priority_idx" ON "support_tickets" USING btree ("status", "priority", "last_message_at");
--> statement-breakpoint
CREATE TABLE "support_ticket_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ticket_id" uuid NOT NULL REFERENCES "public"."support_tickets"("id") ON DELETE cascade,
	"author_user_id" uuid REFERENCES "public"."users"("id") ON DELETE set null,
	"author_role" varchar(16) NOT NULL,
	"body" text NOT NULL,
	"internal_note" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "support_ticket_messages_role_check" CHECK ("author_role" IN ('user', 'admin')),
	CONSTRAINT "support_ticket_messages_body_check" CHECK (length(trim("body")) > 0),
	CONSTRAINT "support_ticket_messages_internal_check" CHECK (NOT ("author_role" = 'user' AND "internal_note" = true))
);
--> statement-breakpoint
CREATE INDEX "support_ticket_messages_ticket_created_idx" ON "support_ticket_messages" USING btree ("ticket_id", "created_at");
--> statement-breakpoint
ALTER TABLE "characters" ADD COLUMN "active_version_id" uuid;
--> statement-breakpoint
ALTER TABLE "character_versions" ADD COLUMN "label" varchar(80) DEFAULT '' NOT NULL;
--> statement-breakpoint
CREATE TABLE "character_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"character_id" uuid NOT NULL REFERENCES "public"."characters"("id") ON DELETE cascade,
	"version_number" integer NOT NULL,
	"change_type" varchar(32) NOT NULL,
	"summary" varchar(200) DEFAULT '' NOT NULL,
	"actor_user_id" uuid REFERENCES "public"."users"("id") ON DELETE set null,
	"snapshot" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "character_history_change_type_check" CHECK ("change_type" IN ('created', 'profile_edited', 'persona_edited', 'gallery_updated', 'portrait_updated', 'restored'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "character_history_char_version_idx" ON "character_history" USING btree ("character_id", "version_number");
--> statement-breakpoint
CREATE INDEX "character_history_char_created_idx" ON "character_history" USING btree ("character_id", "created_at");
--> statement-breakpoint
CREATE TABLE "entity_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"universe_id" uuid NOT NULL REFERENCES "public"."universes"("id") ON DELETE cascade,
	"entity_type" varchar(32) NOT NULL,
	"entity_id" uuid NOT NULL,
	"version_number" integer NOT NULL,
	"change_type" varchar(32) NOT NULL,
	"summary" varchar(200) DEFAULT '' NOT NULL,
	"actor_user_id" uuid REFERENCES "public"."users"("id") ON DELETE set null,
	"snapshot" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "entity_history_entity_type_check" CHECK ("entity_type" IN ('world_record', 'location', 'story', 'timeline'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "entity_history_entity_version_idx" ON "entity_history" USING btree ("entity_type", "entity_id", "version_number");
--> statement-breakpoint
CREATE INDEX "entity_history_entity_created_idx" ON "entity_history" USING btree ("entity_type", "entity_id", "created_at");
--> statement-breakpoint
CREATE INDEX "entity_history_universe_idx" ON "entity_history" USING btree ("universe_id");
