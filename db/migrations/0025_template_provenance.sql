ALTER TABLE "project_templates" ADD COLUMN "source_template_origin" varchar(24) DEFAULT 'original' NOT NULL;--> statement-breakpoint
ALTER TABLE "project_templates" ADD COLUMN "source_template_id" uuid;--> statement-breakpoint
ALTER TABLE "universes" ADD COLUMN "source_template_origin" varchar(24) DEFAULT 'original' NOT NULL;--> statement-breakpoint
ALTER TABLE "universes" ADD COLUMN "source_template_id" uuid;--> statement-breakpoint
ALTER TABLE "project_templates" ADD CONSTRAINT "project_templates_source_template_id_project_templates_id_fk" FOREIGN KEY ("source_template_id") REFERENCES "public"."project_templates"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "universes" ADD CONSTRAINT "universes_source_template_id_project_templates_id_fk" FOREIGN KEY ("source_template_id") REFERENCES "public"."project_templates"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_templates" ADD CONSTRAINT "project_templates_origin_check" CHECK ("project_templates"."source_template_origin" IN ('original', 'verdant', 'global_template', 'marketplace_template'));--> statement-breakpoint
ALTER TABLE "universes" ADD CONSTRAINT "universes_source_template_origin_check" CHECK ("universes"."source_template_origin" IN ('original', 'verdant', 'global_template', 'marketplace_template'));