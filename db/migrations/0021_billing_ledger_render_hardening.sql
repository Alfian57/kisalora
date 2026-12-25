ALTER TABLE "mock_subscriptions" DROP CONSTRAINT IF EXISTS "mock_subscriptions_pkey";--> statement-breakpoint
ALTER TABLE "mock_subscriptions" ADD CONSTRAINT "mock_subscriptions_pk" PRIMARY KEY("owner_user_id","payment_mode");--> statement-breakpoint
ALTER TABLE "credit_grants" ADD COLUMN "revoked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "render_jobs" ADD COLUMN "attempts" integer DEFAULT 0 NOT NULL;