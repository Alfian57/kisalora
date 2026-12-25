ALTER TYPE "public"."generation_status" ADD VALUE 'RECONCILIATION';--> statement-breakpoint
ALTER TABLE "generation_quotes" ADD COLUMN "kind" varchar(16) DEFAULT 'image' NOT NULL;--> statement-breakpoint
ALTER TABLE "generation_quotes" ADD COLUMN "provider_mode" varchar(16) DEFAULT 'mock' NOT NULL;--> statement-breakpoint
ALTER TABLE "generation_quotes" ADD COLUMN "provider_consent_version" varchar(48);--> statement-breakpoint
ALTER TABLE "generation_quotes" ADD COLUMN "parameters" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "generation_quotes" ADD CONSTRAINT "generation_quotes_kind_check" CHECK ("kind" IN ('image', 'audio', 'video', 'llm'));--> statement-breakpoint
ALTER TABLE "generation_quotes" ADD CONSTRAINT "generation_quotes_provider_mode_check" CHECK ("provider_mode" IN ('mock', 'fal'));--> statement-breakpoint
ALTER TABLE "generation_jobs" ADD COLUMN "provider_state" varchar(24) DEFAULT 'NOT_SUBMITTED' NOT NULL;--> statement-breakpoint
ALTER TABLE "generation_jobs" ADD COLUMN "provider_endpoint" varchar(120);--> statement-breakpoint
ALTER TABLE "generation_jobs" ADD COLUMN "provider_request_id" varchar(120);--> statement-breakpoint
ALTER TABLE "generation_jobs" ADD CONSTRAINT "generation_jobs_provider_state_check" CHECK ("provider_state" IN ('NOT_SUBMITTED', 'SUBMITTING', 'SUBMITTED', 'SUCCEEDED', 'FAILED', 'UNKNOWN'));--> statement-breakpoint
CREATE UNIQUE INDEX "generation_jobs_provider_request_idx" ON "generation_jobs" USING btree ("provider_endpoint", "provider_request_id") WHERE "provider_request_id" IS NOT NULL;
