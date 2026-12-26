ALTER TABLE stories
  ADD COLUMN narrative text NOT NULL DEFAULT '',
  ADD COLUMN style varchar(160) NOT NULL DEFAULT '',
  ADD COLUMN deleted_at timestamptz;
--> statement-breakpoint
ALTER TABLE scenes
  ADD COLUMN state_before jsonb NOT NULL DEFAULT '{}',
  ADD COLUMN state_after jsonb NOT NULL DEFAULT '{}',
  ADD COLUMN continuity_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN transition text NOT NULL DEFAULT '',
  ADD COLUMN revision integer NOT NULL DEFAULT 1,
  ADD COLUMN deleted_at timestamptz;
--> statement-breakpoint
ALTER TABLE shots
  ADD COLUMN visual_prompt text NOT NULL DEFAULT '',
  ADD COLUMN tail_frame_asset_id uuid REFERENCES stored_images(id) ON DELETE SET NULL,
  ADD COLUMN continuity_meta jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN revision integer NOT NULL DEFAULT 1,
  ADD COLUMN deleted_at timestamptz;
--> statement-breakpoint
CREATE TABLE "story_timelines" (
	"story_id" uuid PRIMARY KEY NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"composition" jsonb NOT NULL,
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "story_timelines_revision_check" CHECK ("story_timelines"."revision" > 0)
);
--> statement-breakpoint
CREATE TABLE "timeline_checkpoints" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"story_id" uuid NOT NULL,
	"name" varchar(80) NOT NULL,
	"revision" integer NOT NULL,
	"composition" jsonb NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "timeline_checkpoints_revision_check" CHECK ("timeline_checkpoints"."revision" > 0)
);
--> statement-breakpoint
ALTER TABLE "character_versions" ADD COLUMN "profile" jsonb DEFAULT '{}'::jsonb NOT NULL;
--> statement-breakpoint
ALTER TABLE "character_versions" ADD COLUMN "revision" integer DEFAULT 1 NOT NULL;
--> statement-breakpoint
ALTER TABLE "location_versions" ADD COLUMN "details" jsonb DEFAULT '{}'::jsonb NOT NULL;
--> statement-breakpoint
ALTER TABLE "location_versions" ADD COLUMN "revision" integer DEFAULT 1 NOT NULL;
--> statement-breakpoint
ALTER TABLE "shots" ADD COLUMN "production" jsonb DEFAULT '{}'::jsonb NOT NULL;
--> statement-breakpoint
ALTER TABLE "stories" ADD COLUMN "season" integer;
--> statement-breakpoint
ALTER TABLE "stories" ADD COLUMN "episode" integer;
--> statement-breakpoint
ALTER TABLE "story_timelines" ADD CONSTRAINT "story_timelines_story_id_stories_id_fk" FOREIGN KEY ("story_id") REFERENCES "public"."stories"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "story_timelines" ADD CONSTRAINT "story_timelines_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "timeline_checkpoints" ADD CONSTRAINT "timeline_checkpoints_story_id_stories_id_fk" FOREIGN KEY ("story_id") REFERENCES "public"."stories"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "timeline_checkpoints" ADD CONSTRAINT "timeline_checkpoints_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "timeline_checkpoints_story_idx" ON "timeline_checkpoints" USING btree ("story_id","created_at");
--> statement-breakpoint
CREATE UNIQUE INDEX "stories_episodes_idx" ON "stories" USING btree ("universe_id","season","episode") WHERE "stories"."deleted_at" IS NULL;
--> statement-breakpoint
ALTER TABLE "stories" ADD CONSTRAINT "stories_episode_check" CHECK (("stories"."season" IS NULL AND "stories"."episode" IS NULL) OR
    ("stories"."season" IS NOT NULL AND "stories"."episode" IS NOT NULL AND "stories"."season" > 0 AND "stories"."episode" > 0));
