ALTER TABLE "mock_subscriptions" DROP CONSTRAINT IF EXISTS "mock_subscriptions_pkey";--> statement-breakpoint
ALTER TABLE "mock_subscriptions" ADD CONSTRAINT "mock_subscriptions_pk" PRIMARY KEY("owner_user_id","payment_mode");--> statement-breakpoint
ALTER TABLE "credit_grants" ADD COLUMN "revoked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "render_jobs" ADD COLUMN "attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE TABLE "referral_codes" (
	"user_id" uuid PRIMARY KEY NOT NULL REFERENCES "public"."users"("id") ON DELETE cascade,
	"code" varchar(24) NOT NULL UNIQUE,
	"custom_edited_at" timestamp with time zone,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE "referrals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"referrer_user_id" uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE no action,
	"referee_user_id" uuid NOT NULL UNIQUE REFERENCES "public"."users"("id") ON DELETE no action,
	"code_used" varchar(24) NOT NULL,
	"payment_mode" varchar(16) DEFAULT 'mock' NOT NULL,
	"status" varchar(24) DEFAULT 'ATTRIBUTED' NOT NULL,
	"qualifying_intent_id" uuid REFERENCES "public"."checkout_intents"("id") ON DELETE set null,
	"provider_payment_id" varchar(80),
	"referrer_credits" integer DEFAULT 0 NOT NULL,
	"referee_credits" integer DEFAULT 0 NOT NULL,
	"referrer_grant_id" uuid REFERENCES "public"."credit_grants"("id") ON DELETE set null,
	"referee_grant_id" uuid REFERENCES "public"."credit_grants"("id") ON DELETE set null,
	"signup_ip_hash" varchar(64),
	"hold_reason" varchar(120),
	"matures_at" timestamp with time zone,
	"rewarded_at" timestamp with time zone,
	"clawed_back_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "referrals_not_self_check" CHECK ("referrer_user_id" <> "referee_user_id"),
	CONSTRAINT "referrals_status_check" CHECK ("status" IN ('ATTRIBUTED', 'PENDING_MATURATION', 'REWARDED', 'HOLD_REVIEW', 'CLAWED_BACK', 'REJECTED')),
	CONSTRAINT "referrals_credits_check" CHECK ("referrer_credits" >= 0 AND "referee_credits" >= 0)
);--> statement-breakpoint
CREATE INDEX "referrals_referrer_idx" ON "referrals" USING btree ("referrer_user_id", "created_at");--> statement-breakpoint
CREATE INDEX "referrals_status_idx" ON "referrals" USING btree ("status", "matures_at");--> statement-breakpoint
CREATE INDEX "referrals_ip_created_idx" ON "referrals" USING btree ("signup_ip_hash", "created_at");--> statement-breakpoint
CREATE TABLE "referral_milestones" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"referrer_user_id" uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE no action,
	"payment_mode" varchar(16) NOT NULL,
	"tier_threshold" integer NOT NULL,
	"bonus_credits" integer NOT NULL,
	"grant_id" uuid REFERENCES "public"."credit_grants"("id") ON DELETE set null,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "referral_milestones_positive" CHECK ("tier_threshold" > 0 AND "bonus_credits" > 0)
);--> statement-breakpoint
CREATE UNIQUE INDEX "referral_milestones_unique_idx" ON "referral_milestones" USING btree ("referrer_user_id", "payment_mode", "tier_threshold");