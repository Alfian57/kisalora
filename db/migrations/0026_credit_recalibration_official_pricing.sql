-- Data-preserving credit recalibration aligned with verified official 2026-12-31 provider pricing
-- (Google Vertex AI, Alibaba Cloud Model Studio Singapore, ElevenLabs Creator, Dodo Payments).
-- Preserves any custom admin overrides by guarding on prior default values / syncSource.

UPDATE "plans"
SET "limits" = jsonb_set("limits", '{credits}', '45'::jsonb)
WHERE "code" = 'explorer' AND "version" = 1 AND ("limits"->>'credits')::int = 30;
--> statement-breakpoint
UPDATE "plans"
SET "limits" = jsonb_set("limits", '{credits}', '800'::jsonb)
WHERE "code" = 'starter' AND "version" = 1 AND ("limits"->>'credits')::int = 450;
--> statement-breakpoint
UPDATE "plans"
SET "limits" = jsonb_set("limits", '{credits}', '2200'::jsonb)
WHERE "code" = 'creator' AND "version" = 1 AND ("limits"->>'credits')::int = 1400;
--> statement-breakpoint
UPDATE "plans"
SET "limits" = jsonb_set("limits", '{credits}', '6200'::jsonb)
WHERE "code" = 'studio' AND "version" = 1 AND ("limits"->>'credits')::int = 4200;
--> statement-breakpoint
UPDATE "credit_topup_packs" SET "credits" = 500, "updated_at" = now() WHERE "code" = 'small' AND "credits" = 300;
--> statement-breakpoint
UPDATE "credit_topup_packs" SET "credits" = 1600, "updated_at" = now() WHERE "code" = 'medium' AND "credits" = 1000;
--> statement-breakpoint
UPDATE "credit_topup_packs" SET "credits" = 3800, "updated_at" = now() WHERE "code" = 'large' AND "credits" = 2500;
--> statement-breakpoint
UPDATE "credit_topup_packs" SET "credits" = 9000, "updated_at" = now() WHERE "code" = 'mega' AND "credits" = 6000;
--> statement-breakpoint
UPDATE "generation_model_catalog"
SET
  "credits" = 50,
  "estimated_cost_micro_usd" = 206500,
  "capabilities" = jsonb_set(
    jsonb_set(
      jsonb_set(
        "capabilities",
        '{creditsPerSecond}',
        '10'::jsonb
      ),
      '{costMicroUsdPerSecond}',
      '41300'::jsonb
    ),
    '{videoRateByResolution}',
    '{"480p":{"creditsPerSecond":10,"costMicroUsdPerSecond":41300},"720p":{"creditsPerSecond":20,"costMicroUsdPerSecond":82500},"1080p":{"creditsPerSecond":40,"costMicroUsdPerSecond":165000}}'::jsonb
  )
WHERE "code" = 'video-happywan-draft'
  AND "active" = true
  AND COALESCE("capabilities"->>'syncSource', '') <> 'admin_override';
--> statement-breakpoint
UPDATE "generation_model_catalog"
SET
  "credits" = 10,
  "estimated_cost_micro_usd" = 40000
WHERE "code" = 'audio-sfx'
  AND "active" = true
  AND COALESCE("capabilities"->>'syncSource', '') <> 'admin_override';
