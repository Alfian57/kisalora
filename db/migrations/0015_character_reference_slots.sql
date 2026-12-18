CREATE TABLE character_reference_slots (
  character_version_id uuid NOT NULL REFERENCES character_versions(id),
  slot varchar(16) NOT NULL CHECK (slot IN ('front', 'back', 'profile', 'threeQuarter', 'expression', 'pose')),
  asset_id uuid NOT NULL REFERENCES stored_images(id),
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (character_version_id, slot)
);
