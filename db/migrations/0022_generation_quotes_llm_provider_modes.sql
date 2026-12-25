ALTER TABLE "generation_quotes" DROP CONSTRAINT IF EXISTS "generation_quotes_provider_mode_check";
--> statement-breakpoint
ALTER TABLE "generation_quotes" ADD CONSTRAINT "generation_quotes_provider_mode_check" CHECK ("provider_mode" IN ('mock', 'fal', 'openrouter', 'direct'));
