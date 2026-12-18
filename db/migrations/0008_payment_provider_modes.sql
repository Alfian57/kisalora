ALTER TABLE "mock_subscriptions" ADD COLUMN "payment_mode" varchar(16) DEFAULT 'mock' NOT NULL;--> statement-breakpoint
ALTER TABLE "mock_subscriptions" ADD COLUMN "provider_subscription_id" varchar(80);--> statement-breakpoint
ALTER TABLE "checkout_intents" ADD COLUMN "payment_mode" varchar(16) DEFAULT 'mock' NOT NULL;--> statement-breakpoint
ALTER TABLE "checkout_intents" ADD COLUMN "provider_session_id" varchar(80);--> statement-breakpoint
ALTER TABLE "checkout_intents" ADD COLUMN "provider_payment_id" varchar(80);--> statement-breakpoint
ALTER TABLE "checkout_intents" ADD COLUMN "checkout_url" text;--> statement-breakpoint
ALTER TABLE "credit_grants" ADD CONSTRAINT "credit_grants_mode_check" CHECK ("mode" IN ('legacy', 'mock', 'test', 'live'));--> statement-breakpoint
CREATE UNIQUE INDEX "checkout_intents_provider_session_idx" ON "checkout_intents" USING btree ("provider_session_id") WHERE "provider_session_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "checkout_intents_provider_payment_idx" ON "checkout_intents" USING btree ("provider_payment_id") WHERE "provider_payment_id" IS NOT NULL;--> statement-breakpoint
CREATE TABLE "payment_webhook_events" (
  "event_id" varchar(128) PRIMARY KEY NOT NULL,
  "payment_mode" varchar(16) NOT NULL,
  "event_type" varchar(64) NOT NULL,
  "received_at" timestamp with time zone DEFAULT now() NOT NULL
);
