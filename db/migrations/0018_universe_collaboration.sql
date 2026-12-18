CREATE TYPE "universe_member_role" AS ENUM ('editor', 'reviewer');
--> statement-breakpoint
CREATE TABLE "universe_members" (
	"universe_id" uuid NOT NULL REFERENCES "universes"("id") ON DELETE CASCADE,
	"user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
	"role" "universe_member_role" NOT NULL,
	"invited_by" uuid NOT NULL REFERENCES "users"("id"),
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "universe_members_pk" PRIMARY KEY("universe_id", "user_id")
);
--> statement-breakpoint
CREATE INDEX "universe_members_user_idx" ON "universe_members" USING btree ("user_id", "universe_id");
--> statement-breakpoint
CREATE TABLE "universe_invitations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"universe_id" uuid NOT NULL REFERENCES "universes"("id") ON DELETE CASCADE,
	"email" varchar(320) NOT NULL,
	"role" "universe_member_role" NOT NULL,
	"token_hash" varchar(64) NOT NULL UNIQUE,
	"invited_by" uuid NOT NULL REFERENCES "users"("id"),
	"expires_at" timestamp with time zone NOT NULL,
	"accepted_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "universe_invitations_expiry_check" CHECK ("expires_at" > "created_at")
);
--> statement-breakpoint
CREATE UNIQUE INDEX "universe_invitations_active_email" ON "universe_invitations" USING btree ("universe_id", "email")
	WHERE "accepted_at" IS NULL AND "revoked_at" IS NULL;
--> statement-breakpoint
CREATE INDEX "universe_invitations_project_idx" ON "universe_invitations" USING btree ("universe_id", "created_at");
