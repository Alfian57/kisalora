CREATE TABLE world_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  universe_id uuid NOT NULL REFERENCES universes(id),
  kind varchar(16) NOT NULL CHECK (kind IN ('style', 'prop', 'lore', 'region', 'organization', 'culture', 'history', 'rule', 'power')),
  active_version integer,
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
--> statement-breakpoint
CREATE INDEX world_records_universe ON world_records(universe_id, kind);
--> statement-breakpoint
CREATE TABLE world_record_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  record_id uuid NOT NULL REFERENCES world_records(id),
  version_number integer NOT NULL CHECK (version_number > 0),
  title varchar(120) NOT NULL,
  description text NOT NULL DEFAULT '',
  details jsonb NOT NULL DEFAULT '{}',
  reference_id uuid REFERENCES stored_images(id),
  approved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
--> statement-breakpoint
CREATE UNIQUE INDEX world_record_versions_number ON world_record_versions(record_id, version_number);
--> statement-breakpoint
ALTER TABLE "world_record_versions" ADD COLUMN "revision" integer DEFAULT 1 NOT NULL;
