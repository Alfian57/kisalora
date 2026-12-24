CREATE TABLE character_reference_slots (
  character_version_id uuid NOT NULL REFERENCES character_versions(id),
  slot varchar(24) NOT NULL CHECK (slot IN ('front', 'back', 'sideLeft', 'sideRight', 'threeQuarter', 'faceDetail', 'bodyDetail', 'outfitDetail', 'expression', 'pose')),
  asset_id uuid NOT NULL REFERENCES stored_images(id),
  notes varchar(500) NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (character_version_id, slot)
);
