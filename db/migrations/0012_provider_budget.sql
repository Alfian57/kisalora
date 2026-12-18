ALTER TABLE generation_jobs
  ADD COLUMN provider_budget_micro_usd bigint
    CHECK (provider_budget_micro_usd > 0),
  ADD COLUMN priority integer NOT NULL DEFAULT 0 CHECK (priority IN (0, 1));
--> statement-breakpoint
CREATE INDEX generation_jobs_provider_budget_time ON generation_jobs (created_at)
  WHERE provider_budget_micro_usd IS NOT NULL;
--> statement-breakpoint
ALTER TABLE render_jobs ADD COLUMN attempt uuid;
--> statement-breakpoint
ALTER TABLE generation_quotes ADD COLUMN shot_id uuid REFERENCES shots(id), ADD COLUMN context_digest varchar(64);
--> statement-breakpoint
CREATE TABLE story_acknowledgments (
  owner_id uuid NOT NULL REFERENCES users(id),
  shot_id uuid NOT NULL REFERENCES shots(id),
  warning_id varchar(64) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
--> statement-breakpoint
CREATE UNIQUE INDEX story_acknowledgments_owner_shot_warning ON story_acknowledgments(owner_id, shot_id, warning_id);
