ALTER TABLE "mock_subscriptions" ADD COLUMN "payment_mode" varchar(16) DEFAULT 'mock' NOT NULL;--> statement-breakpoint
ALTER TABLE "mock_subscriptions" ADD COLUMN "provider_subscription_id" varchar(80);--> statement-breakpoint
ALTER TABLE "mock_subscriptions" ADD COLUMN "provider_customer_id" varchar(80);--> statement-breakpoint
ALTER TABLE "mock_subscriptions" ADD COLUMN "provider_status" varchar(24);--> statement-breakpoint
ALTER TABLE "mock_subscriptions" ADD COLUMN "last_provider_event_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "mock_subscriptions" ADD COLUMN "billing_interval" varchar(10) DEFAULT 'month' NOT NULL;--> statement-breakpoint
ALTER TABLE "mock_subscriptions" ADD COLUMN "scheduled_billing_interval" varchar(10);--> statement-breakpoint
ALTER TABLE "mock_subscriptions" ADD COLUMN "credit_cycles_granted" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "mock_subscriptions" ADD COLUMN "next_credit_drip_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "mock_subscriptions" ADD CONSTRAINT "mock_subscriptions_interval_check" CHECK ("billing_interval" IN ('month', 'year'));--> statement-breakpoint
ALTER TABLE "mock_subscriptions" ADD CONSTRAINT "mock_subscriptions_scheduled_interval_check" CHECK ("scheduled_billing_interval" IS NULL OR "scheduled_billing_interval" IN ('month', 'year'));--> statement-breakpoint
ALTER TABLE "mock_subscriptions" ADD CONSTRAINT "mock_subscriptions_provider_status_check" CHECK ("provider_status" IS NULL OR "provider_status" IN ('pending', 'active', 'past_due', 'on_hold', 'paused', 'cancelled', 'failed', 'expired'));--> statement-breakpoint
ALTER TABLE "mock_subscriptions" ADD CONSTRAINT "mock_subscriptions_cycles_check" CHECK ("credit_cycles_granted" >= 1);--> statement-breakpoint
CREATE INDEX "mock_subscriptions_provider_sub_idx" ON "mock_subscriptions" USING btree ("payment_mode","provider_subscription_id") WHERE "provider_subscription_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "billing_reviews" ADD COLUMN "reason_code" varchar(48);--> statement-breakpoint
ALTER TABLE "checkout_intents" ADD COLUMN "payment_mode" varchar(16) DEFAULT 'mock' NOT NULL;--> statement-breakpoint
ALTER TABLE "checkout_intents" ADD COLUMN "billing_interval" varchar(10) DEFAULT 'month' NOT NULL;--> statement-breakpoint
ALTER TABLE "checkout_intents" ADD CONSTRAINT "checkout_intents_interval_check" CHECK ("billing_interval" IN ('month', 'year'));--> statement-breakpoint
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
--> statement-breakpoint
CREATE TABLE "plan_product_mappings" (
	"plan_id" uuid NOT NULL,
	"payment_mode" varchar(8) NOT NULL,
	"billing_interval" varchar(10) DEFAULT 'month' NOT NULL,
	"product_id" varchar(80) NOT NULL,
	"verified_price_cents" integer NOT NULL,
	"currency" varchar(3) NOT NULL,
	"validated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "plan_product_mappings_pk" PRIMARY KEY("plan_id", "payment_mode", "billing_interval"),
	CONSTRAINT "plan_product_mappings_mode_check" CHECK ("payment_mode" IN ('test', 'live')),
	CONSTRAINT "plan_product_mappings_interval_check" CHECK ("billing_interval" IN ('month', 'year')),
	CONSTRAINT "plan_product_mappings_price_check" CHECK ("verified_price_cents" > 0 AND "currency" = 'USD')
);
--> statement-breakpoint
ALTER TABLE "plan_product_mappings" ADD CONSTRAINT "plan_product_mappings_plan_id_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."plans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "plan_product_mappings_mode_product" ON "plan_product_mappings" USING btree ("payment_mode", "product_id");
