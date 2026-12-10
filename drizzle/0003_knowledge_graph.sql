CREATE TABLE "concept_aliases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"concept_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"alias" text NOT NULL,
	"normalized_alias" text NOT NULL,
	"source" text NOT NULL,
	CONSTRAINT "concept_aliases_source_chk" CHECK ("concept_aliases"."source" in ('ai','rename','merge'))
);
--> statement-breakpoint
CREATE TABLE "concept_edges" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"from_concept_id" uuid NOT NULL,
	"to_concept_id" uuid NOT NULL,
	"relation" text NOT NULL,
	"origin" text NOT NULL,
	"review_status" text NOT NULL,
	"basis" text NOT NULL,
	"rationale" text DEFAULT '' NOT NULL,
	"confidence" real,
	"cascade_from_concept_id" uuid,
	"status_before_cascade" text,
	"created_run_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reviewed_at" timestamp with time zone,
	CONSTRAINT "concept_edges_id_user_uq" UNIQUE("id","user_id"),
	CONSTRAINT "concept_edges_pair_uq" UNIQUE("user_id","subject_id","from_concept_id","to_concept_id","relation"),
	CONSTRAINT "concept_edges_relation_chk" CHECK ("concept_edges"."relation" in ('prerequisite','related')),
	CONSTRAINT "concept_edges_origin_chk" CHECK ("concept_edges"."origin" in ('ai','learner')),
	CONSTRAINT "concept_edges_review_chk" CHECK ("concept_edges"."review_status" in ('proposed','confirmed','rejected')),
	CONSTRAINT "concept_edges_basis_chk" CHECK ("concept_edges"."basis" in ('stated','inferred','learner')),
	CONSTRAINT "concept_edges_learner_chk" CHECK ("concept_edges"."origin" <> 'learner' or "concept_edges"."review_status" <> 'proposed'),
	CONSTRAINT "concept_edges_noloop_chk" CHECK ("concept_edges"."from_concept_id" <> "concept_edges"."to_concept_id"),
	CONSTRAINT "concept_edges_related_order_chk" CHECK ("concept_edges"."relation" <> 'related' or "concept_edges"."from_concept_id" < "concept_edges"."to_concept_id"),
	CONSTRAINT "concept_edges_confidence_chk" CHECK ("concept_edges"."confidence" is null or ("concept_edges"."confidence" >= 0 and "concept_edges"."confidence" <= 1))
);
--> statement-breakpoint
CREATE TABLE "concepts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"name" text NOT NULL,
	"normalized_name" text NOT NULL,
	"summary" text DEFAULT '' NOT NULL,
	"topic" text,
	"origin" text NOT NULL,
	"review_status" text NOT NULL,
	"locked_fields" text[] DEFAULT '{}'::text[] NOT NULL,
	"merged_into_id" uuid,
	"pos_x" real,
	"pos_y" real,
	"created_run_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reviewed_at" timestamp with time zone,
	CONSTRAINT "concepts_id_user_uq" UNIQUE("id","user_id"),
	CONSTRAINT "concepts_id_subject_user_uq" UNIQUE("id","subject_id","user_id"),
	CONSTRAINT "concepts_origin_chk" CHECK ("concepts"."origin" in ('ai','learner')),
	CONSTRAINT "concepts_review_chk" CHECK ("concepts"."review_status" in ('proposed','confirmed','rejected')),
	CONSTRAINT "concepts_learner_chk" CHECK ("concepts"."origin" <> 'learner' or "concepts"."review_status" = 'confirmed'),
	CONSTRAINT "concepts_name_chk" CHECK (char_length("concepts"."name") between 2 and 80),
	CONSTRAINT "concepts_merge_chk" CHECK ("concepts"."merged_into_id" is null or "concepts"."merged_into_id" <> "concepts"."id")
);
--> statement-breakpoint
CREATE TABLE "extraction_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"scope_material_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"provider" text,
	"data_source" text NOT NULL,
	"prompt_version" integer DEFAULT 1 NOT NULL,
	"continues_run_id" uuid,
	"resolved" boolean DEFAULT false NOT NULL,
	"cursor" jsonb,
	"pending" jsonb,
	"report" jsonb,
	"error_code" text,
	"error_message" text,
	"batches_done" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	CONSTRAINT "extraction_runs_id_user_uq" UNIQUE("id","user_id"),
	CONSTRAINT "extraction_runs_status_chk" CHECK ("extraction_runs"."status" in ('queued','running','succeeded','partial','failed')),
	CONSTRAINT "extraction_runs_source_chk" CHECK ("extraction_runs"."data_source" in ('synthetic','learner'))
);
--> statement-breakpoint
CREATE TABLE "graph_evidence" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"concept_id" uuid,
	"edge_id" uuid,
	"material_id" uuid,
	"chunk_id" uuid,
	"material_title" text NOT NULL,
	"section_heading" text,
	"page" integer,
	"quote" text,
	"char_start" integer,
	"char_end" integer,
	"state" text NOT NULL,
	"state_changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_run_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "graph_evidence_target_chk" CHECK (("graph_evidence"."concept_id" is not null)::int + ("graph_evidence"."edge_id" is not null)::int = 1),
	CONSTRAINT "graph_evidence_state_chk" CHECK ("graph_evidence"."state" in ('verified','unverifiable','source_removed')),
	CONSTRAINT "graph_evidence_verified_chk" CHECK ("graph_evidence"."state" <> 'verified' or ("graph_evidence"."quote" is not null and "graph_evidence"."char_start" is not null and "graph_evidence"."char_end" is not null and "graph_evidence"."material_id" is not null)),
	CONSTRAINT "graph_evidence_removed_chk" CHECK ("graph_evidence"."state" <> 'source_removed' or ("graph_evidence"."quote" is null and "graph_evidence"."char_start" is null and "graph_evidence"."char_end" is null and "graph_evidence"."material_id" is null and "graph_evidence"."chunk_id" is null and "graph_evidence"."section_heading" is null))
);
--> statement-breakpoint
CREATE TABLE "graph_revisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"concept_id" uuid,
	"edge_id" uuid,
	"actor" text NOT NULL,
	"action" text NOT NULL,
	"change" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "graph_revisions_actor_chk" CHECK ("graph_revisions"."actor" in ('learner','ai'))
);
--> statement-breakpoint
CREATE TABLE "merge_suggestions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"concept_id" uuid NOT NULL,
	"candidate_id" uuid NOT NULL,
	"score" real NOT NULL,
	"reason" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"created_run_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	CONSTRAINT "merge_suggestions_pair_uq" UNIQUE("user_id","subject_id","concept_id","candidate_id"),
	CONSTRAINT "merge_suggestions_status_chk" CHECK ("merge_suggestions"."status" in ('open','dismissed','merged')),
	CONSTRAINT "merge_suggestions_distinct_chk" CHECK ("merge_suggestions"."concept_id" <> "merge_suggestions"."candidate_id")
);
--> statement-breakpoint
ALTER TABLE "materials" ADD COLUMN "data_source" text DEFAULT 'learner' NOT NULL;--> statement-breakpoint
ALTER TABLE "concept_aliases" ADD CONSTRAINT "concept_aliases_owner_fk" FOREIGN KEY ("concept_id","subject_id","user_id") REFERENCES "public"."concepts"("id","subject_id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "concept_edges" ADD CONSTRAINT "concept_edges_from_fk" FOREIGN KEY ("from_concept_id","subject_id","user_id") REFERENCES "public"."concepts"("id","subject_id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "concept_edges" ADD CONSTRAINT "concept_edges_to_fk" FOREIGN KEY ("to_concept_id","subject_id","user_id") REFERENCES "public"."concepts"("id","subject_id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "concepts" ADD CONSTRAINT "concepts_subject_owner_fk" FOREIGN KEY ("subject_id","user_id") REFERENCES "public"."subjects"("id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extraction_runs" ADD CONSTRAINT "extraction_runs_subject_fk" FOREIGN KEY ("subject_id","user_id") REFERENCES "public"."subjects"("id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "graph_evidence" ADD CONSTRAINT "graph_evidence_concept_fk" FOREIGN KEY ("concept_id","subject_id","user_id") REFERENCES "public"."concepts"("id","subject_id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "graph_evidence" ADD CONSTRAINT "graph_evidence_edge_fk" FOREIGN KEY ("edge_id","user_id") REFERENCES "public"."concept_edges"("id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "graph_evidence" ADD CONSTRAINT "graph_evidence_subject_fk" FOREIGN KEY ("subject_id","user_id") REFERENCES "public"."subjects"("id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "graph_revisions" ADD CONSTRAINT "graph_revisions_subject_fk" FOREIGN KEY ("subject_id","user_id") REFERENCES "public"."subjects"("id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merge_suggestions" ADD CONSTRAINT "merge_suggestions_concept_fk" FOREIGN KEY ("concept_id","subject_id","user_id") REFERENCES "public"."concepts"("id","subject_id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merge_suggestions" ADD CONSTRAINT "merge_suggestions_candidate_fk" FOREIGN KEY ("candidate_id","subject_id","user_id") REFERENCES "public"."concepts"("id","subject_id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "concept_aliases_uq" ON "concept_aliases" USING btree ("user_id","subject_id","normalized_alias");--> statement-breakpoint
CREATE INDEX "concept_edges_subject_idx" ON "concept_edges" USING btree ("user_id","subject_id","review_status");--> statement-breakpoint
CREATE UNIQUE INDEX "concepts_name_uq" ON "concepts" USING btree ("user_id","subject_id","normalized_name") WHERE "concepts"."merged_into_id" is null;--> statement-breakpoint
CREATE INDEX "concepts_subject_idx" ON "concepts" USING btree ("user_id","subject_id","review_status");--> statement-breakpoint
CREATE UNIQUE INDEX "extraction_runs_continues_uq" ON "extraction_runs" USING btree ("continues_run_id") WHERE "extraction_runs"."continues_run_id" is not null;--> statement-breakpoint
CREATE INDEX "extraction_runs_subject_idx" ON "extraction_runs" USING btree ("user_id","subject_id","created_at");--> statement-breakpoint
CREATE INDEX "graph_evidence_concept_idx" ON "graph_evidence" USING btree ("user_id","concept_id");--> statement-breakpoint
CREATE INDEX "graph_evidence_edge_idx" ON "graph_evidence" USING btree ("user_id","edge_id");--> statement-breakpoint
CREATE INDEX "graph_evidence_material_idx" ON "graph_evidence" USING btree ("user_id","material_id");--> statement-breakpoint
CREATE UNIQUE INDEX "graph_evidence_concept_uq" ON "graph_evidence" USING btree ("concept_id","material_id","char_start","char_end") WHERE "graph_evidence"."concept_id" is not null and "graph_evidence"."state" <> 'source_removed';--> statement-breakpoint
CREATE UNIQUE INDEX "graph_evidence_edge_uq" ON "graph_evidence" USING btree ("edge_id","material_id","char_start","char_end") WHERE "graph_evidence"."edge_id" is not null and "graph_evidence"."state" <> 'source_removed';--> statement-breakpoint
CREATE INDEX "graph_revisions_concept_idx" ON "graph_revisions" USING btree ("user_id","concept_id","created_at");--> statement-breakpoint
ALTER TABLE "materials" ADD CONSTRAINT "materials_source_chk" CHECK ("materials"."data_source" in ('learner','synthetic'));