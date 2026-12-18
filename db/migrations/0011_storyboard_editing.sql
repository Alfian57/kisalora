ALTER TABLE stories
  ADD COLUMN narrative text NOT NULL DEFAULT '',
  ADD COLUMN style varchar(160) NOT NULL DEFAULT '',
  ADD COLUMN deleted_at timestamptz;
--> statement-breakpoint
ALTER TABLE scenes
  ADD COLUMN state_before jsonb NOT NULL DEFAULT '{}',
  ADD COLUMN state_after jsonb NOT NULL DEFAULT '{}',
  ADD COLUMN transition text NOT NULL DEFAULT '',
  ADD COLUMN revision integer NOT NULL DEFAULT 1,
  ADD COLUMN deleted_at timestamptz;
--> statement-breakpoint
ALTER TABLE shots
  ADD COLUMN revision integer NOT NULL DEFAULT 1,
  ADD COLUMN deleted_at timestamptz;
