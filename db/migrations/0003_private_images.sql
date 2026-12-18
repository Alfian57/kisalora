CREATE TABLE "stored_images" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_user_id" uuid NOT NULL,
	"universe_id" uuid NOT NULL,
	"original_name" varchar(180),
	"mime" varchar(40),
	"bytes" bigint NOT NULL,
	"sha256" varchar(64),
	"width" integer,
	"height" integer,
	"ready_at" timestamp with time zone,
	"approved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stored_images_size_check" CHECK ("stored_images"."bytes" > 0),
	CONSTRAINT "stored_images_ready_check" CHECK (
    ("stored_images"."ready_at" IS NULL AND "stored_images"."approved_at" IS NULL) OR
    ("stored_images"."ready_at" IS NOT NULL AND "stored_images"."original_name" IS NOT NULL AND
      "stored_images"."mime" IS NOT NULL AND "stored_images"."sha256" IS NOT NULL AND
      "stored_images"."width" IS NOT NULL AND "stored_images"."height" IS NOT NULL)
  )
);
--> statement-breakpoint
ALTER TABLE "stored_images" ADD CONSTRAINT "stored_images_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stored_images" ADD CONSTRAINT "stored_images_universe_id_universes_id_fk" FOREIGN KEY ("universe_id") REFERENCES "public"."universes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "stored_images_owner_idx" ON "stored_images" USING btree ("owner_user_id");--> statement-breakpoint
CREATE INDEX "stored_images_universe_idx" ON "stored_images" USING btree ("universe_id","created_at");