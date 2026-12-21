CREATE TYPE "public"."generation_status" AS ENUM('QUEUED', 'PROCESSING', 'SAVING', 'COMPLETED', 'FAILED', 'CANCELLED');--> statement-breakpoint
CREATE TABLE "billing_reviews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_user_id" uuid NOT NULL,
	"intent_id" uuid,
	"provider_payment_id" varchar(80) NOT NULL,
	"payment_mode" varchar(8) NOT NULL,
	"resolved_at" timestamp with time zone,
	"resolved_by" uuid,
	"resolution" varchar(32),
	"note" varchar(500),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "billing_reviews_payment_mode_check" CHECK ("payment_mode" IN ('mock', 'test', 'live'))
);
--> statement-breakpoint
ALTER TABLE "billing_reviews" ADD CONSTRAINT "billing_reviews_resolution_check" CHECK (
	("resolved_at" IS NULL AND "resolved_by" IS NULL AND "resolution" IS NULL) OR
	("resolved_at" IS NOT NULL AND "resolved_by" IS NOT NULL AND "resolution" IS NOT NULL)
);--> statement-breakpoint
CREATE TABLE "checkout_intents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_user_id" uuid NOT NULL,
	"idempotency_key" varchar(128) NOT NULL,
	"kind" varchar(16) NOT NULL,
	"code" varchar(16) NOT NULL,
	"plan_id" uuid,
	"price_cents" integer NOT NULL,
	"currency" varchar(3) NOT NULL,
	"credits" integer NOT NULL,
	"status" varchar(16) DEFAULT 'PENDING' NOT NULL,
	"grant_id" uuid,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "checkout_intents_status" CHECK ("checkout_intents"."status" IN ('PENDING', 'PAID', 'CANCELLED', 'REFUNDED')),
	CONSTRAINT "checkout_intents_amounts" CHECK ("checkout_intents"."price_cents" > 0 AND "checkout_intents"."credits" > 0)
);
--> statement-breakpoint
CREATE TABLE "credit_allocations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"job_id" uuid NOT NULL,
	"grant_id" uuid NOT NULL,
	"amount" integer NOT NULL,
	CONSTRAINT "credit_allocations_positive" CHECK ("credit_allocations"."amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "credit_ledger" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_user_id" uuid NOT NULL,
	"grant_id" uuid NOT NULL,
	"job_id" uuid,
	"event_key" text NOT NULL,
	"type" varchar(16) NOT NULL,
	"available_delta" integer NOT NULL,
	"reserved_delta" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "credit_ledger_event_key_unique" UNIQUE("event_key"),
	CONSTRAINT "credit_ledger_type" CHECK ("credit_ledger"."type" IN ('GRANT', 'RESERVE', 'COMMIT', 'RELEASE', 'EXPIRE', 'ADJUSTMENT'))
);
--> statement-breakpoint
CREATE TABLE "credit_reservations" (
	"job_id" uuid PRIMARY KEY NOT NULL,
	"owner_user_id" uuid NOT NULL,
	"total" integer NOT NULL,
	"state" varchar(16) DEFAULT 'RESERVED' NOT NULL,
	"settled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "credit_reservations_positive" CHECK ("credit_reservations"."total" > 0),
	CONSTRAINT "credit_reservations_state" CHECK ("credit_reservations"."state" IN ('RESERVED', 'COMMITTED', 'RELEASED'))
);
--> statement-breakpoint
CREATE TABLE "generation_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_user_id" uuid NOT NULL,
	"universe_id" uuid NOT NULL,
	"quote_id" uuid NOT NULL,
	"idempotency_key" varchar(128) NOT NULL,
	"status" "generation_status" DEFAULT 'QUEUED' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"attempt_token" uuid,
	"lease_until" timestamp with time zone,
	"cancel_requested_at" timestamp with time zone,
	"error_code" varchar(48),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "generation_jobs_quote_id_unique" UNIQUE("quote_id")
);
--> statement-breakpoint
CREATE TABLE "generation_outbox" (
	"job_id" uuid PRIMARY KEY NOT NULL,
	"published_at" timestamp with time zone,
	"not_before" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "generation_quotes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_user_id" uuid NOT NULL,
	"universe_id" uuid NOT NULL,
	"model_code" varchar(40) NOT NULL,
	"model_version" integer NOT NULL,
	"prompt" text NOT NULL,
	"reference_id" uuid,
	"credits" integer NOT NULL,
	"estimated_provider_cost_micro_usd" bigint,
	"estimated_storage_bytes" integer NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "generation_quotes_positive" CHECK ("generation_quotes"."credits" > 0 AND "generation_quotes"."estimated_storage_bytes" > 0)
);
--> statement-breakpoint
CREATE TABLE "mock_payment_events" (
	"event_key" text PRIMARY KEY NOT NULL,
	"owner_user_id" uuid NOT NULL,
	"intent_id" uuid,
	"type" varchar(24) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mock_subscriptions" (
	"owner_user_id" uuid PRIMARY KEY NOT NULL,
	"plan_id" uuid NOT NULL,
	"period_start" timestamp with time zone NOT NULL,
	"period_end" timestamp with time zone NOT NULL,
	"scheduled_plan_id" uuid,
	"cancel_at_period_end" boolean DEFAULT false NOT NULL,
	"ended_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mock_subscriptions_period_check" CHECK ("mock_subscriptions"."period_end" > "mock_subscriptions"."period_start")
);
--> statement-breakpoint
ALTER TABLE "credit_grants" ADD COLUMN "mode" varchar(16) DEFAULT 'legacy' NOT NULL;--> statement-breakpoint
ALTER TABLE "stored_images" ADD COLUMN "generation_job_id" uuid;--> statement-breakpoint
ALTER TABLE "billing_reviews" ADD CONSTRAINT "billing_reviews_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_reviews" ADD CONSTRAINT "billing_reviews_intent_id_checkout_intents_id_fk" FOREIGN KEY ("intent_id") REFERENCES "public"."checkout_intents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_reviews" ADD CONSTRAINT "billing_reviews_resolved_by_users_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checkout_intents" ADD CONSTRAINT "checkout_intents_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checkout_intents" ADD CONSTRAINT "checkout_intents_plan_id_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."plans"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checkout_intents" ADD CONSTRAINT "checkout_intents_grant_id_credit_grants_id_fk" FOREIGN KEY ("grant_id") REFERENCES "public"."credit_grants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_allocations" ADD CONSTRAINT "credit_allocations_job_id_credit_reservations_job_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."credit_reservations"("job_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_allocations" ADD CONSTRAINT "credit_allocations_grant_id_credit_grants_id_fk" FOREIGN KEY ("grant_id") REFERENCES "public"."credit_grants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_ledger" ADD CONSTRAINT "credit_ledger_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_ledger" ADD CONSTRAINT "credit_ledger_grant_id_credit_grants_id_fk" FOREIGN KEY ("grant_id") REFERENCES "public"."credit_grants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_ledger" ADD CONSTRAINT "credit_ledger_job_id_generation_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."generation_jobs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_reservations" ADD CONSTRAINT "credit_reservations_job_id_generation_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."generation_jobs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_reservations" ADD CONSTRAINT "credit_reservations_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "generation_jobs" ADD CONSTRAINT "generation_jobs_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "generation_jobs" ADD CONSTRAINT "generation_jobs_universe_id_universes_id_fk" FOREIGN KEY ("universe_id") REFERENCES "public"."universes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "generation_jobs" ADD CONSTRAINT "generation_jobs_quote_id_generation_quotes_id_fk" FOREIGN KEY ("quote_id") REFERENCES "public"."generation_quotes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "generation_outbox" ADD CONSTRAINT "generation_outbox_job_id_generation_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."generation_jobs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "generation_quotes" ADD CONSTRAINT "generation_quotes_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "generation_quotes" ADD CONSTRAINT "generation_quotes_universe_id_universes_id_fk" FOREIGN KEY ("universe_id") REFERENCES "public"."universes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "generation_quotes" ADD CONSTRAINT "generation_quotes_reference_id_stored_images_id_fk" FOREIGN KEY ("reference_id") REFERENCES "public"."stored_images"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mock_payment_events" ADD CONSTRAINT "mock_payment_events_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mock_payment_events" ADD CONSTRAINT "mock_payment_events_intent_id_checkout_intents_id_fk" FOREIGN KEY ("intent_id") REFERENCES "public"."checkout_intents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mock_subscriptions" ADD CONSTRAINT "mock_subscriptions_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mock_subscriptions" ADD CONSTRAINT "mock_subscriptions_plan_id_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."plans"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mock_subscriptions" ADD CONSTRAINT "mock_subscriptions_scheduled_plan_id_plans_id_fk" FOREIGN KEY ("scheduled_plan_id") REFERENCES "public"."plans"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "checkout_intents_owner_key" ON "checkout_intents" USING btree ("owner_user_id","idempotency_key");--> statement-breakpoint
CREATE INDEX "checkout_intents_owner_created" ON "checkout_intents" USING btree ("owner_user_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "credit_allocations_job_grant" ON "credit_allocations" USING btree ("job_id","grant_id");--> statement-breakpoint
CREATE INDEX "credit_ledger_owner_created_idx" ON "credit_ledger" USING btree ("owner_user_id","created_at","id");--> statement-breakpoint
CREATE INDEX "credit_ledger_grant_idx" ON "credit_ledger" USING btree ("grant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "generation_jobs_owner_key" ON "generation_jobs" USING btree ("owner_user_id","idempotency_key");--> statement-breakpoint
CREATE INDEX "generation_jobs_owner_created_idx" ON "generation_jobs" USING btree ("owner_user_id","created_at","id");--> statement-breakpoint
CREATE INDEX "generation_jobs_lease_idx" ON "generation_jobs" USING btree ("status","lease_until");--> statement-breakpoint
CREATE INDEX "generation_outbox_pending_idx" ON "generation_outbox" USING btree ("created_at") WHERE "generation_outbox"."published_at" IS NULL;--> statement-breakpoint
CREATE INDEX "generation_quotes_owner_created_idx" ON "generation_quotes" USING btree ("owner_user_id","created_at");--> statement-breakpoint
CREATE INDEX "billing_reviews_intent_idx" ON "billing_reviews" USING btree ("intent_id");--> statement-breakpoint
CREATE UNIQUE INDEX "billing_reviews_open_provider_payment_idx" ON "billing_reviews" USING btree ("provider_payment_id") WHERE "resolved_at" IS NULL;--> statement-breakpoint
CREATE INDEX "billing_reviews_open_created_idx" ON "billing_reviews" USING btree ("created_at") WHERE "resolved_at" IS NULL;--> statement-breakpoint
ALTER TABLE "stored_images" ADD CONSTRAINT "stored_images_generation_job_id_generation_jobs_id_fk" FOREIGN KEY ("generation_job_id") REFERENCES "public"."generation_jobs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stored_images" ADD CONSTRAINT "stored_images_generation_job_id_unique" UNIQUE("generation_job_id");--> statement-breakpoint
CREATE FUNCTION "reject_credit_ledger_mutation"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'credit_ledger is append-only';
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE TRIGGER "credit_ledger_append_only"
BEFORE UPDATE OR DELETE OR TRUNCATE ON "credit_ledger"
FOR EACH STATEMENT EXECUTE FUNCTION "reject_credit_ledger_mutation"();
