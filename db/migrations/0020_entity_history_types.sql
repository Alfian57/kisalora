ALTER TABLE "entity_history" DROP CONSTRAINT IF EXISTS "entity_history_entity_type_check";
--> statement-breakpoint
ALTER TABLE "entity_history" ADD CONSTRAINT "entity_history_entity_type_check" CHECK ("entity_type" IN ('world_record', 'location', 'story', 'timeline', 'relationship_map', 'place_map', 'asset'));
