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
