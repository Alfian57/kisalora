CREATE TYPE "public"."asset_type" AS ENUM('image', 'audio', 'video');--> statement-breakpoint
ALTER TABLE "stored_images" ADD COLUMN "asset_type" "asset_type" DEFAULT 'image' NOT NULL;--> statement-breakpoint
ALTER TABLE "stored_images" ADD COLUMN "render_source" varchar(16) DEFAULT 'upload' NOT NULL;--> statement-breakpoint
ALTER TABLE "stored_images" ADD COLUMN "duration_ms" integer;--> statement-breakpoint
ALTER TABLE "stored_images" DROP CONSTRAINT "stored_images_ready_check";--> statement-breakpoint
ALTER TABLE "stored_images" ADD CONSTRAINT "stored_images_ready_check" CHECK (
  ("ready_at" IS NULL AND "approved_at" IS NULL) OR
  ("ready_at" IS NOT NULL AND "original_name" IS NOT NULL AND "mime" IS NOT NULL AND "sha256" IS NOT NULL AND
   (("asset_type" = 'image' AND "width" IS NOT NULL AND "height" IS NOT NULL AND "duration_ms" IS NULL) OR
    ("asset_type" = 'audio' AND "width" IS NULL AND "height" IS NULL AND "duration_ms" IS NOT NULL AND "duration_ms" > 0) OR
    ("asset_type" = 'video' AND "width" IS NOT NULL AND "height" IS NOT NULL AND "width" > 0 AND "height" > 0 AND "duration_ms" IS NOT NULL AND "duration_ms" > 0)))
);--> statement-breakpoint
CREATE TABLE "render_jobs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "owner_user_id" uuid NOT NULL REFERENCES "users"("id"),
  "universe_id" uuid NOT NULL REFERENCES "universes"("id"),
  "output_asset_id" uuid NOT NULL UNIQUE REFERENCES "stored_images"("id"),
  "idempotency_key" varchar(128) NOT NULL,
  "status" varchar(16) DEFAULT 'QUEUED' NOT NULL,
  "manifest" jsonb NOT NULL,
  "error_code" varchar(48),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "render_jobs_status_check" CHECK ("status" IN ('QUEUED', 'PROCESSING', 'COMPLETED', 'FAILED'))
);--> statement-breakpoint
CREATE UNIQUE INDEX "render_jobs_owner_key" ON "render_jobs" USING btree ("owner_user_id", "idempotency_key");--> statement-breakpoint
CREATE INDEX "render_jobs_owner_created_idx" ON "render_jobs" USING btree ("owner_user_id", "created_at");
