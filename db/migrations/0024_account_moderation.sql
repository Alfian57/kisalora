CREATE TABLE "account_ban_appeals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ban_id" uuid NOT NULL,
	"message" varchar(2000) NOT NULL,
	"status" varchar(16) DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reviewed_at" timestamp with time zone,
	"reviewed_by" uuid,
	"decision_note" varchar(500),
	CONSTRAINT "account_ban_appeals_ban_id_unique" UNIQUE("ban_id"),
	CONSTRAINT "account_ban_appeals_status_check" CHECK ("account_ban_appeals"."status" IN ('pending', 'accepted', 'rejected', 'closed')),
	CONSTRAINT "account_ban_appeals_review_check" CHECK (("account_ban_appeals"."status" = 'pending' AND "account_ban_appeals"."reviewed_at" IS NULL AND "account_ban_appeals"."reviewed_by" IS NULL AND "account_ban_appeals"."decision_note" IS NULL) OR ("account_ban_appeals"."status" <> 'pending' AND "account_ban_appeals"."reviewed_at" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "account_bans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"banned_by" uuid,
	"reason" varchar(500) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone,
	"lifted_at" timestamp with time zone,
	"lifted_by" uuid,
	"lift_reason" varchar(500),
	CONSTRAINT "account_bans_expiry_check" CHECK ("account_bans"."expires_at" IS NULL OR "account_bans"."expires_at" > "account_bans"."created_at"),
	CONSTRAINT "account_bans_lift_check" CHECK ("account_bans"."lifted_at" IS NOT NULL OR ("account_bans"."lifted_by" IS NULL AND "account_bans"."lift_reason" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "project_templates" ADD COLUMN "source_template_origin" varchar(24) DEFAULT 'original' NOT NULL;--> statement-breakpoint
ALTER TABLE "project_templates" ADD COLUMN "source_template_id" uuid;--> statement-breakpoint
ALTER TABLE "universes" ADD COLUMN "source_template_origin" varchar(24) DEFAULT 'original' NOT NULL;--> statement-breakpoint
ALTER TABLE "universes" ADD COLUMN "source_template_id" uuid;--> statement-breakpoint
ALTER TABLE "account_ban_appeals" ADD CONSTRAINT "account_ban_appeals_ban_id_account_bans_id_fk" FOREIGN KEY ("ban_id") REFERENCES "public"."account_bans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_ban_appeals" ADD CONSTRAINT "account_ban_appeals_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_bans" ADD CONSTRAINT "account_bans_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_bans" ADD CONSTRAINT "account_bans_banned_by_users_id_fk" FOREIGN KEY ("banned_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_bans" ADD CONSTRAINT "account_bans_lifted_by_users_id_fk" FOREIGN KEY ("lifted_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "account_ban_appeals_status_created_idx" ON "account_ban_appeals" USING btree ("status","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "account_bans_current_idx" ON "account_bans" USING btree ("user_id") WHERE "account_bans"."lifted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "account_bans_user_created_idx" ON "account_bans" USING btree ("user_id","created_at");--> statement-breakpoint
ALTER TABLE "project_templates" ADD CONSTRAINT "project_templates_source_template_id_project_templates_id_fk" FOREIGN KEY ("source_template_id") REFERENCES "public"."project_templates"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "universes" ADD CONSTRAINT "universes_source_template_id_project_templates_id_fk" FOREIGN KEY ("source_template_id") REFERENCES "public"."project_templates"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_templates" ADD CONSTRAINT "project_templates_origin_check" CHECK ("project_templates"."source_template_origin" IN ('original', 'verdant', 'global_template', 'marketplace_template'));--> statement-breakpoint
ALTER TABLE "universes" ADD CONSTRAINT "universes_source_template_origin_check" CHECK ("universes"."source_template_origin" IN ('original', 'verdant', 'global_template', 'marketplace_template'));