ALTER TABLE "users" ADD COLUMN "must_change_password" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
CREATE TABLE "generation_model_catalog" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" varchar(40) NOT NULL,
	"version" integer NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"credits" integer NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "generation_model_catalog_version_check" CHECK ("version" > 0 AND "credits" > 0)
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
INSERT INTO "generation_model_catalog" ("code", "version", "credits") VALUES
	('image-draft', 1, 2),
	('image-reference', 1, 10),
	('image-premium', 1, 20),
	('video-premium-5s', 1, 100),
	('video-premium-10s', 1, 200),
	('video-5s', 2, 50),
	('video-10s', 2, 100),
	('voice-en', 2, 25),
	('voice-id', 2, 25);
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
	"category" varchar(24) DEFAULT 'other' NOT NULL,
	"direction" varchar(16) DEFAULT 'mutual' NOT NULL,
	"status" varchar(16) DEFAULT 'active' NOT NULL,
	"strength" integer DEFAULT 3 NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"story_links" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "character_relationships_distinct_check" CHECK ("source_character_id" <> "target_character_id"),
	CONSTRAINT "character_relationships_label_check" CHECK (length(trim("label")) > 0),
	CONSTRAINT "character_relationships_category_check" CHECK ("category" IN ('family', 'ally', 'romance', 'mentor', 'rival', 'enemy', 'secret', 'other')),
	CONSTRAINT "character_relationships_direction_check" CHECK ("direction" IN ('oneWay', 'mutual')),
	CONSTRAINT "character_relationships_status_check" CHECK ("status" IN ('active', 'past', 'strained', 'secret')),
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
	CONSTRAINT "project_templates_category_check" CHECK ("category" IN ('general', 'series', 'shortFilm', 'worldbuilding', 'characterPack', 'animation')),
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
	"category" varchar(24) DEFAULT 'route' NOT NULL,
	"direction" varchar(16) DEFAULT 'mutual' NOT NULL,
	"status" varchar(16) DEFAULT 'open' NOT NULL,
	"travel_time" varchar(120) DEFAULT '' NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"story_links" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "location_connections_distinct_check" CHECK ("source_location_id" <> "target_location_id"),
	CONSTRAINT "location_connections_label_check" CHECK (length(trim("label")) > 0),
	CONSTRAINT "location_connections_category_check" CHECK ("category" IN ('route', 'contains', 'adjacent', 'secret', 'portal', 'waterway', 'trade', 'other')),
	CONSTRAINT "location_connections_direction_check" CHECK ("direction" IN ('oneWay', 'mutual')),
	CONSTRAINT "location_connections_status_check" CHECK ("status" IN ('open', 'restricted', 'blocked', 'hidden')),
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
