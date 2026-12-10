CREATE TABLE "chunks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"material_id" uuid NOT NULL,
	"section_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"ordinal" integer NOT NULL,
	"text" text NOT NULL,
	"token_estimate" integer NOT NULL,
	"char_start" integer NOT NULL,
	"char_end" integer NOT NULL,
	"page" integer,
	CONSTRAINT "chunks_material_ordinal_uq" UNIQUE("material_id","ordinal"),
	CONSTRAINT "chunks_offsets_chk" CHECK ("chunks"."char_end" >= "chunks"."char_start")
);
--> statement-breakpoint
CREATE TABLE "curriculum_nodes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"version_id" uuid NOT NULL,
	"parent_id" uuid,
	"kind" text NOT NULL,
	"code" text,
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"level_label" text,
	"period_label" text,
	"position" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "curriculum_nodes_kind_chk" CHECK ("curriculum_nodes"."kind" in ('level','subject','course','module','topic','objective'))
);
--> statement-breakpoint
CREATE TABLE "curriculum_templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"audience" text NOT NULL,
	"region" text,
	"source_note" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'published' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "curriculum_templates_audience_chk" CHECK ("curriculum_templates"."audience" in ('school','tertiary','general')),
	CONSTRAINT "curriculum_templates_status_chk" CHECK ("curriculum_templates"."status" in ('published','retired'))
);
--> statement-breakpoint
CREATE TABLE "curriculum_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"template_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"published_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "curriculum_versions_template_version_uq" UNIQUE("template_id","version"),
	CONSTRAINT "curriculum_versions_status_chk" CHECK ("curriculum_versions"."status" in ('draft','published'))
);
--> statement-breakpoint
CREATE TABLE "material_sections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"material_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"ordinal" integer NOT NULL,
	"heading" text,
	"page_start" integer,
	"page_end" integer,
	"char_start" integer NOT NULL,
	"char_end" integer NOT NULL,
	CONSTRAINT "material_sections_id_user_uq" UNIQUE("id","user_id"),
	CONSTRAINT "material_sections_material_ordinal_uq" UNIQUE("material_id","ordinal"),
	CONSTRAINT "material_sections_offsets_chk" CHECK ("material_sections"."char_end" >= "material_sections"."char_start")
);
--> statement-breakpoint
CREATE TABLE "material_texts" (
	"material_id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"text" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "materials" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"original_filename" text,
	"declared_mime" text,
	"detected_mime" text,
	"size_bytes" integer,
	"sha256" text,
	"storage_key" text,
	"status" text DEFAULT 'awaiting_upload' NOT NULL,
	"stage" text,
	"error_code" text,
	"error_message" text,
	"page_count" integer,
	"char_count" integer,
	"extraction_method" text,
	"pipeline_version" integer DEFAULT 1 NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"job_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"processed_at" timestamp with time zone,
	CONSTRAINT "materials_id_user_uq" UNIQUE("id","user_id"),
	CONSTRAINT "materials_kind_chk" CHECK ("materials"."kind" in ('file','pasted_text')),
	CONSTRAINT "materials_status_chk" CHECK ("materials"."status" in ('awaiting_upload','queued','processing','ready','failed','cancelled')),
	CONSTRAINT "materials_title_chk" CHECK (char_length("materials"."title") between 1 and 200)
);
--> statement-breakpoint
CREATE TABLE "subjects" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"context" text DEFAULT 'independent' NOT NULL,
	"level_label" text,
	"period_label" text,
	"curriculum_version_id" uuid,
	"curriculum_node_id" uuid,
	"status" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "subjects_id_user_uq" UNIQUE("id","user_id"),
	CONSTRAINT "subjects_context_chk" CHECK ("subjects"."context" in ('school','tertiary','independent')),
	CONSTRAINT "subjects_status_chk" CHECK ("subjects"."status" in ('active','archived')),
	CONSTRAINT "subjects_title_chk" CHECK (char_length("subjects"."title") between 1 and 120)
);
--> statement-breakpoint
ALTER TABLE "chunks" ADD CONSTRAINT "chunks_owner_fk" FOREIGN KEY ("material_id","user_id") REFERENCES "public"."materials"("id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chunks" ADD CONSTRAINT "chunks_section_owner_fk" FOREIGN KEY ("section_id","user_id") REFERENCES "public"."material_sections"("id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "curriculum_nodes" ADD CONSTRAINT "curriculum_nodes_version_id_curriculum_versions_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."curriculum_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "curriculum_nodes" ADD CONSTRAINT "curriculum_nodes_parent_id_curriculum_nodes_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."curriculum_nodes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "curriculum_versions" ADD CONSTRAINT "curriculum_versions_template_id_curriculum_templates_id_fk" FOREIGN KEY ("template_id") REFERENCES "public"."curriculum_templates"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "material_sections" ADD CONSTRAINT "material_sections_owner_fk" FOREIGN KEY ("material_id","user_id") REFERENCES "public"."materials"("id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "material_texts" ADD CONSTRAINT "material_texts_owner_fk" FOREIGN KEY ("material_id","user_id") REFERENCES "public"."materials"("id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "materials" ADD CONSTRAINT "materials_subject_owner_fk" FOREIGN KEY ("subject_id","user_id") REFERENCES "public"."subjects"("id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "materials" ADD CONSTRAINT "materials_user_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subjects" ADD CONSTRAINT "subjects_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subjects" ADD CONSTRAINT "subjects_curriculum_version_id_curriculum_versions_id_fk" FOREIGN KEY ("curriculum_version_id") REFERENCES "public"."curriculum_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subjects" ADD CONSTRAINT "subjects_curriculum_node_id_curriculum_nodes_id_fk" FOREIGN KEY ("curriculum_node_id") REFERENCES "public"."curriculum_nodes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "chunks_subject_idx" ON "chunks" USING btree ("user_id","subject_id");--> statement-breakpoint
CREATE INDEX "curriculum_nodes_version_idx" ON "curriculum_nodes" USING btree ("version_id","parent_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "curriculum_templates_slug_uq" ON "curriculum_templates" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "materials_subject_idx" ON "materials" USING btree ("user_id","subject_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "materials_subject_sha_uq" ON "materials" USING btree ("user_id","subject_id","sha256") WHERE "materials"."sha256" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "subjects_user_title_uq" ON "subjects" USING btree ("user_id",lower("title"));--> statement-breakpoint
CREATE INDEX "subjects_user_idx" ON "subjects" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE FUNCTION curriculum_nodes_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v uuid; st text;
BEGIN
  IF TG_OP = 'DELETE' THEN v := OLD.version_id; ELSE v := NEW.version_id; END IF;
  SELECT status INTO st FROM curriculum_versions WHERE id = v;
  IF st = 'published' THEN
    RAISE EXCEPTION 'curriculum version is published and immutable' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER curriculum_nodes_immutable BEFORE INSERT OR UPDATE OR DELETE ON curriculum_nodes
  FOR EACH ROW EXECUTE FUNCTION curriculum_nodes_guard();
--> statement-breakpoint
CREATE FUNCTION curriculum_versions_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'published' THEN
    RAISE EXCEPTION 'curriculum version is published and immutable' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER curriculum_versions_immutable BEFORE UPDATE OR DELETE ON curriculum_versions
  FOR EACH ROW EXECUTE FUNCTION curriculum_versions_guard();
