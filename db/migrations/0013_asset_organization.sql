ALTER TABLE stored_images
  ADD COLUMN title varchar(120) NOT NULL DEFAULT '',
  ADD COLUMN tags jsonb NOT NULL DEFAULT '[]',
  ADD COLUMN origin_prompt text NOT NULL DEFAULT '',
  ADD COLUMN origin_provider varchar(120) NOT NULL DEFAULT '',
  ADD COLUMN archived_at timestamptz;
--> statement-breakpoint
CREATE INDEX stored_images_library_order ON stored_images(universe_id, created_at DESC, id DESC) WHERE ready_at IS NOT NULL;
--> statement-breakpoint
ALTER TABLE "stored_images" ADD COLUMN "folder" varchar(80) DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE "stored_images" ADD COLUMN "parent_asset_id" uuid;
--> statement-breakpoint
ALTER TABLE "stored_images" ADD CONSTRAINT "stored_images_parent_asset_id_stored_images_id_fk" FOREIGN KEY ("parent_asset_id") REFERENCES "public"."stored_images"("id") ON DELETE no action ON UPDATE no action;
