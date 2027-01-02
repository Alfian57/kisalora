CREATE TABLE "refund_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_user_id" uuid NOT NULL,
	"checkout_intent_id" uuid NOT NULL,
	"payment_mode" varchar(8) NOT NULL,
	"provider_payment_id" varchar(80),
	"grant_id" uuid,
	"status" varchar(24) DEFAULT 'PENDING_REVIEW' NOT NULL,
	"reason_category" varchar(40) NOT NULL,
	"reason_details" varchar(1000) NOT NULL,
	"eligibility_tier" varchar(32) NOT NULL,
	"eligibility_snapshot" jsonb NOT NULL,
	"dodo_refund_id" varchar(80),
	"refunded_amount_cents" integer,
	"refund_fee_cents" integer,
	"currency" varchar(8) DEFAULT 'USD' NOT NULL,
	"network_reference" varchar(120),
	"network_reference_type" varchar(40),
	"network_reference_updated_at" timestamp with time zone,
	"provider_failure_code" varchar(64),
	"provider_failure_message" varchar(500),
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	"admin_decision_note" varchar(500),
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "refund_requests_payment_mode_check" CHECK ("refund_requests"."payment_mode" IN ('mock', 'test', 'live')),
	CONSTRAINT "refund_requests_status_check" CHECK ("refund_requests"."status" IN ('PENDING_REVIEW', 'APPROVED_PROCESSING', 'REFUNDED', 'REJECTED', 'FAILED', 'WITHDRAWN')),
	CONSTRAINT "refund_requests_eligibility_check" CHECK ("refund_requests"."eligibility_tier" IN ('STANDARD_ELIGIBLE', 'EXCEPTION_REVIEW_ONLY'))
);
--> statement-breakpoint
CREATE TABLE "refund_retention_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_user_id" uuid NOT NULL,
	"checkout_intent_id" uuid NOT NULL,
	"payment_mode" varchar(8) NOT NULL,
	"event_type" varchar(24) NOT NULL,
	"reason_category" varchar(40),
	"alternative_action" varchar(32),
	"refund_request_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "refund_retention_events_mode_check" CHECK ("refund_retention_events"."payment_mode" IN ('mock', 'test', 'live')),
	CONSTRAINT "refund_retention_events_type_check" CHECK ("refund_retention_events"."event_type" IN ('FLOW_OPENED', 'REASON_SELECTED', 'ALTERNATIVE_CHOSEN', 'REQUEST_SUBMITTED'))
);
--> statement-breakpoint
ALTER TABLE "refund_requests" ADD CONSTRAINT "refund_requests_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refund_requests" ADD CONSTRAINT "refund_requests_checkout_intent_id_checkout_intents_id_fk" FOREIGN KEY ("checkout_intent_id") REFERENCES "public"."checkout_intents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refund_requests" ADD CONSTRAINT "refund_requests_grant_id_credit_grants_id_fk" FOREIGN KEY ("grant_id") REFERENCES "public"."credit_grants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refund_requests" ADD CONSTRAINT "refund_requests_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refund_retention_events" ADD CONSTRAINT "refund_retention_events_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refund_retention_events" ADD CONSTRAINT "refund_retention_events_checkout_intent_id_checkout_intents_id_fk" FOREIGN KEY ("checkout_intent_id") REFERENCES "public"."checkout_intents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refund_retention_events" ADD CONSTRAINT "refund_retention_events_refund_request_id_refund_requests_id_fk" FOREIGN KEY ("refund_request_id") REFERENCES "public"."refund_requests"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "refund_requests_active_intent_uidx" ON "refund_requests" USING btree ("checkout_intent_id") WHERE "refund_requests"."status" IN ('PENDING_REVIEW', 'APPROVED_PROCESSING', 'REFUNDED');--> statement-breakpoint
CREATE INDEX "refund_requests_owner_created_idx" ON "refund_requests" USING btree ("owner_user_id","created_at");--> statement-breakpoint
CREATE INDEX "refund_requests_status_created_idx" ON "refund_requests" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "refund_requests_reason_created_idx" ON "refund_requests" USING btree ("reason_category","created_at");--> statement-breakpoint
CREATE INDEX "refund_requests_provider_payment_idx" ON "refund_requests" USING btree ("provider_payment_id");--> statement-breakpoint
CREATE INDEX "refund_requests_dodo_refund_idx" ON "refund_requests" USING btree ("dodo_refund_id");--> statement-breakpoint
CREATE INDEX "refund_retention_events_created_idx" ON "refund_retention_events" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "refund_retention_events_reason_idx" ON "refund_retention_events" USING btree ("reason_category","created_at");--> statement-breakpoint
CREATE INDEX "refund_retention_events_owner_intent_idx" ON "refund_retention_events" USING btree ("owner_user_id","checkout_intent_id");