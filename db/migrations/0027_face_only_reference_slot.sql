-- Custom SQL migration file: allow spoiler-free `faceOnly` character reference slot
ALTER TABLE "character_reference_slots" DROP CONSTRAINT IF EXISTS "character_reference_slots_slot_check";
--> statement-breakpoint
ALTER TABLE "character_reference_slots" ADD CONSTRAINT "character_reference_slots_slot_check" CHECK ("slot" IN ('masterSheet', 'accessoriesSheet', 'faceOnly'));
--> statement-breakpoint
UPDATE "generation_model_catalog"
SET "capabilities" = ("capabilities" - 'requiresAudioInput') || '{"supportsVideoReference":true}'::jsonb
WHERE "code" = 'audio-dubbing';
