ALTER TABLE "users" ADD COLUMN "must_change_password" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
CREATE TABLE "generation_model_catalog" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" varchar(40) NOT NULL,
	"version" integer NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"credits" integer NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "generation_model_catalog_version_check" CHECK ("version" > 0 AND "credits" > 0)
);
--> statement-breakpoint
ALTER TABLE "generation_model_catalog" ADD CONSTRAINT "generation_model_catalog_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "generation_model_catalog_version_idx" ON "generation_model_catalog" USING btree ("code", "version");--> statement-breakpoint
CREATE UNIQUE INDEX "generation_model_catalog_active_idx" ON "generation_model_catalog" USING btree ("code") WHERE "active";--> statement-breakpoint
CREATE TABLE "system_heartbeats" (
	"process" varchar(32) PRIMARY KEY NOT NULL,
	"last_seen_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
INSERT INTO "generation_model_catalog" ("code", "version", "credits") VALUES
	('image-draft', 1, 2),
	('image-reference', 1, 10),
	('image-premium', 1, 20),
	('video-premium-5s', 1, 100),
	('video-premium-10s', 1, 200),
	('video-5s', 2, 50),
	('video-10s', 2, 100),
	('voice-en', 2, 25),
	('voice-id', 2, 25);
--> statement-breakpoint
CREATE TABLE "payment_webhook_failures" (
	"event_id" varchar(128) PRIMARY KEY NOT NULL,
	"payment_mode" varchar(8) NOT NULL,
	"failure_code" varchar(48) NOT NULL,
	"attempts" integer DEFAULT 1 NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_webhook_failures_mode_check" CHECK ("payment_mode" IN ('test', 'live')),
	CONSTRAINT "payment_webhook_failures_attempts_check" CHECK ("attempts" > 0)
);
--> statement-breakpoint
CREATE INDEX "payment_webhook_failures_last_seen_idx" ON "payment_webhook_failures" USING btree ("last_seen_at");
