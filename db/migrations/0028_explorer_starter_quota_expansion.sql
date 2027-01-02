-- Data-preserving quota expansion (Option B: generous workspace planning with AI/export monetization).
-- Preserves any custom admin overrides by guarding each field on prior v1 default values.

UPDATE "plans"
SET "limits" = "limits"
  || jsonb_build_object(
       'universes', CASE WHEN ("limits"->>'universes')::int = 1 THEN 3 ELSE ("limits"->>'universes')::int END,
       'characters', CASE WHEN ("limits"->>'characters')::int = 3 THEN 5 ELSE ("limits"->>'characters')::int END,
       'locations', CASE WHEN ("limits"->>'locations')::int = 3 THEN 5 ELSE ("limits"->>'locations')::int END,
       'stories', CASE WHEN ("limits"->>'stories')::int = 1 THEN 3 ELSE ("limits"->>'stories')::int END,
       'storageBytes', CASE WHEN ("limits"->>'storageBytes')::bigint = 250000000 THEN 500000000 ELSE ("limits"->>'storageBytes')::bigint END
     )
WHERE "code" = 'explorer' AND "version" = 1;
--> statement-breakpoint
UPDATE "plans"
SET "limits" = jsonb_set("limits", '{universes}', '5'::jsonb)
WHERE "code" = 'starter' AND "version" = 1 AND ("limits"->>'universes')::int = 3;
