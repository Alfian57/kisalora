CREATE TYPE "universe_member_role" AS ENUM ('editor', 'reviewer');
--> statement-breakpoint
CREATE TABLE "universe_members" (
	"universe_id" uuid NOT NULL REFERENCES "universes"("id") ON DELETE CASCADE,
	"user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
	"role" "universe_member_role" NOT NULL,
	"invited_by" uuid NOT NULL REFERENCES "users"("id"),
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "universe_members_pk" PRIMARY KEY("universe_id", "user_id")
);
--> statement-breakpoint
CREATE INDEX "universe_members_user_idx" ON "universe_members" USING btree ("user_id", "universe_id");
--> statement-breakpoint
CREATE TABLE "universe_invitations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"universe_id" uuid NOT NULL REFERENCES "universes"("id") ON DELETE CASCADE,
	"email" varchar(320) NOT NULL,
	"role" "universe_member_role" NOT NULL,
	"token_hash" varchar(64) NOT NULL UNIQUE,
	"invited_by" uuid NOT NULL REFERENCES "users"("id"),
	"expires_at" timestamp with time zone NOT NULL,
	"accepted_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "universe_invitations_expiry_check" CHECK ("expires_at" > "created_at")
);
--> statement-breakpoint
CREATE UNIQUE INDEX "universe_invitations_active_email" ON "universe_invitations" USING btree ("universe_id", "email")
	WHERE "accepted_at" IS NULL AND "revoked_at" IS NULL;
--> statement-breakpoint
CREATE INDEX "universe_invitations_project_idx" ON "universe_invitations" USING btree ("universe_id", "created_at");
--> statement-breakpoint
CREATE TABLE "project_folders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"name" varchar(80) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_folders_name_check" CHECK (length(trim("project_folders"."name")) > 0)
);
--> statement-breakpoint
CREATE TABLE "universe_preferences" (
	"user_id" uuid NOT NULL,
	"universe_id" uuid NOT NULL,
	"folder_id" uuid,
	"favorite" boolean DEFAULT false NOT NULL,
	"last_story_id" uuid,
	"last_mode" varchar(20) DEFAULT 'overview' NOT NULL,
	"playhead_ms" integer DEFAULT 0 NOT NULL,
	"selected_clip_id" uuid,
	"last_opened_at" timestamp with time zone,
	CONSTRAINT "universe_preferences_pk" PRIMARY KEY("user_id","universe_id"),
	CONSTRAINT "universe_preferences_playhead_check" CHECK ("universe_preferences"."playhead_ms" >= 0)
);
--> statement-breakpoint
ALTER TABLE "universes" ADD COLUMN "cover_asset_id" uuid;
--> statement-breakpoint
ALTER TABLE "project_folders" ADD CONSTRAINT "project_folders_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "universe_preferences" ADD CONSTRAINT "universe_preferences_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "universe_preferences" ADD CONSTRAINT "universe_preferences_universe_id_universes_id_fk" FOREIGN KEY ("universe_id") REFERENCES "public"."universes"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "universe_preferences" ADD CONSTRAINT "universe_preferences_folder_id_project_folders_id_fk" FOREIGN KEY ("folder_id") REFERENCES "public"."project_folders"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "universe_preferences" ADD CONSTRAINT "universe_preferences_last_story_id_stories_id_fk" FOREIGN KEY ("last_story_id") REFERENCES "public"."stories"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "project_folders_owner_name_idx" ON "project_folders" USING btree ("user_id",lower("name"));
--> statement-breakpoint
CREATE INDEX "universe_preferences_folder_idx" ON "universe_preferences" USING btree ("folder_id");
--> statement-breakpoint
ALTER TABLE "universes" ADD CONSTRAINT "universes_cover_asset_id_stored_images_id_fk" FOREIGN KEY ("cover_asset_id") REFERENCES "public"."stored_images"("id") ON DELETE set null ON UPDATE no action;
