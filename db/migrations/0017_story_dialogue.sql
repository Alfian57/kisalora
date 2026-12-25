CREATE TABLE dialogue_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  story_id uuid NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
  shot_id uuid NOT NULL REFERENCES shots(id) ON DELETE CASCADE,
  speaker varchar(120) NOT NULL,
  text varchar(2000) NOT NULL,
  spoken_language varchar(35) NOT NULL,
  voice_profile_code varchar(80) NOT NULL,
  voice_profile_version integer NOT NULL DEFAULT 1,
  start_ms integer NOT NULL,
  end_ms integer NOT NULL,
  revision integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT dialogue_lines_time_check CHECK (start_ms >= 0 AND end_ms > start_ms),
  CONSTRAINT dialogue_lines_revision_check CHECK (revision > 0 AND voice_profile_version > 0)
);
--> statement-breakpoint
CREATE INDEX dialogue_lines_shot_order_idx ON dialogue_lines(shot_id, start_ms, id);
--> statement-breakpoint
ALTER TABLE "dialogue_lines" ADD COLUMN "audio_id" uuid;
--> statement-breakpoint
ALTER TABLE "dialogue_lines" ADD CONSTRAINT "dialogue_lines_audio_id_stored_images_id_fk" FOREIGN KEY ("audio_id") REFERENCES "public"."stored_images"("id") ON DELETE no action ON UPDATE no action;
