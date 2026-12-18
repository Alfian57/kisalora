ALTER TABLE "credit_grants" ADD COLUMN "provider_payment_id" varchar(80);--> statement-breakpoint
CREATE UNIQUE INDEX "credit_grants_provider_payment_idx" ON "credit_grants" USING btree ("mode", "provider_payment_id") WHERE "provider_payment_id" IS NOT NULL;
