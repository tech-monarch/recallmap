CREATE TABLE "assessment_answers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"attempt_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"question_id" uuid NOT NULL,
	"question_version_id" uuid NOT NULL,
	"option_order" jsonb,
	"response" jsonb,
	"status" text DEFAULT 'draft' NOT NULL,
	"grading_method" text,
	"observation" text,
	"score" numeric(4, 3),
	"grading_confidence" numeric(3, 2),
	"feedback" jsonb,
	"presentation_number" integer,
	"answered_at" timestamp with time zone,
	"graded_at" timestamp with time zone,
	CONSTRAINT "assessment_answers_id_user_uq" UNIQUE("id","user_id"),
	CONSTRAINT "assessment_answers_position_uq" UNIQUE("attempt_id","position"),
	CONSTRAINT "assessment_answers_status_chk" CHECK ("assessment_answers"."status" in ('draft','skipped','graded','ungradable')),
	CONSTRAINT "assessment_answers_observation_chk" CHECK ("assessment_answers"."observation" is null or "assessment_answers"."observation" in ('correct','incorrect','partial')),
	CONSTRAINT "assessment_answers_method_chk" CHECK ("assessment_answers"."grading_method" is null or "assessment_answers"."grading_method" in ('deterministic','ai_rubric')),
	CONSTRAINT "assessment_answers_position_chk" CHECK ("assessment_answers"."position" >= 1),
	CONSTRAINT "assessment_answers_graded_chk" CHECK (("assessment_answers"."status" = 'graded') = ("assessment_answers"."observation" is not null and "assessment_answers"."score" is not null and "assessment_answers"."grading_method" is not null) and ("assessment_answers"."status" <> 'graded' or (("assessment_answers"."observation" = 'correct' and "assessment_answers"."score" = 1) or ("assessment_answers"."observation" = 'incorrect' and "assessment_answers"."score" = 0) or ("assessment_answers"."observation" = 'partial' and "assessment_answers"."score" > 0 and "assessment_answers"."score" < 1))))
);
--> statement-breakpoint
CREATE TABLE "assessment_attempts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"assessment_id" uuid NOT NULL,
	"attempt_no" integer NOT NULL,
	"status" text DEFAULT 'in_progress' NOT NULL,
	"seed" integer NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"submitted_at" timestamp with time zone,
	"graded_at" timestamp with time zone,
	"summary" jsonb,
	CONSTRAINT "assessment_attempts_id_user_uq" UNIQUE("id","user_id"),
	CONSTRAINT "assessment_attempts_no_uq" UNIQUE("assessment_id","attempt_no"),
	CONSTRAINT "assessment_attempts_status_chk" CHECK ("assessment_attempts"."status" in ('in_progress','graded','abandoned')),
	CONSTRAINT "assessment_attempts_no_chk" CHECK ("assessment_attempts"."attempt_no" >= 1),
	CONSTRAINT "assessment_attempts_graded_chk" CHECK ("assessment_attempts"."status" <> 'graded' or ("assessment_attempts"."summary" is not null and "assessment_attempts"."graded_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "assessment_evidence" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "assessment_evidence_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"user_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"concept_id" uuid NOT NULL,
	"concept_name" text NOT NULL,
	"attempt_id" uuid NOT NULL,
	"assessment_id" uuid NOT NULL,
	"answer_id" uuid NOT NULL,
	"question_id" uuid NOT NULL,
	"question_version_id" uuid NOT NULL,
	"observation" text NOT NULL,
	"score" numeric(4, 3) NOT NULL,
	"format" text NOT NULL,
	"grading_method" text NOT NULL,
	"grading_confidence" numeric(3, 2) NOT NULL,
	"difficulty" text NOT NULL,
	"presentation_number" integer NOT NULL,
	"context" text NOT NULL,
	"response" jsonb NOT NULL,
	"origin" text NOT NULL,
	"source_grounded" boolean NOT NULL,
	"generator_version" text NOT NULL,
	"observed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"excluded_reason" text,
	"excluded_at" timestamp with time zone,
	CONSTRAINT "assessment_evidence_seq_uq" UNIQUE("seq"),
	CONSTRAINT "assessment_evidence_answer_uq" UNIQUE("answer_id"),
	CONSTRAINT "assessment_evidence_observation_chk" CHECK ("assessment_evidence"."observation" in ('correct','incorrect','partial')),
	CONSTRAINT "assessment_evidence_score_chk" CHECK (("assessment_evidence"."observation" = 'correct' and "assessment_evidence"."score" = 1) or ("assessment_evidence"."observation" = 'incorrect' and "assessment_evidence"."score" = 0) or ("assessment_evidence"."observation" = 'partial' and "assessment_evidence"."score" > 0 and "assessment_evidence"."score" < 1)),
	CONSTRAINT "assessment_evidence_format_chk" CHECK ("assessment_evidence"."format" in ('multiple_choice','true_false','short_answer')),
	CONSTRAINT "assessment_evidence_method_chk" CHECK ("assessment_evidence"."grading_method" in ('deterministic','ai_rubric')),
	CONSTRAINT "assessment_evidence_confidence_chk" CHECK ("assessment_evidence"."grading_confidence" between 0 and 1 and ("assessment_evidence"."grading_method" <> 'deterministic' or "assessment_evidence"."grading_confidence" = 1)),
	CONSTRAINT "assessment_evidence_difficulty_chk" CHECK ("assessment_evidence"."difficulty" in ('easy','medium','hard')),
	CONSTRAINT "assessment_evidence_presentation_chk" CHECK ("assessment_evidence"."presentation_number" >= 1),
	CONSTRAINT "assessment_evidence_context_chk" CHECK ("assessment_evidence"."context" in ('practice','check','follow_up','retention_check')),
	CONSTRAINT "assessment_evidence_origin_chk" CHECK ("assessment_evidence"."origin" in ('rule_based','ai','manual')),
	CONSTRAINT "assessment_evidence_grounded_chk" CHECK ("assessment_evidence"."source_grounded" = true),
	CONSTRAINT "assessment_evidence_exclusion_reason_chk" CHECK ("assessment_evidence"."excluded_reason" is null or "assessment_evidence"."excluded_reason" in ('question_flagged','question_invalid')),
	CONSTRAINT "assessment_evidence_exclusion_pair_chk" CHECK (("assessment_evidence"."excluded_reason" is null) = ("assessment_evidence"."excluded_at" is null))
);
--> statement-breakpoint
CREATE TABLE "assessment_items" (
	"assessment_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"question_id" uuid NOT NULL,
	"question_version_id" uuid NOT NULL,
	"concept_id" uuid NOT NULL,
	CONSTRAINT "assessment_items_pk" PRIMARY KEY("assessment_id","position"),
	CONSTRAINT "assessment_items_position_chk" CHECK ("assessment_items"."position" >= 1)
);
--> statement-breakpoint
CREATE TABLE "assessment_question_sources" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"role" text NOT NULL,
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
	CONSTRAINT "assessment_question_sources_role_chk" CHECK ("assessment_question_sources"."role" in ('stem','answer_support')),
	CONSTRAINT "assessment_question_sources_state_chk" CHECK ("assessment_question_sources"."state" in ('verified','unverifiable','source_removed')),
	CONSTRAINT "assessment_question_sources_verified_chk" CHECK ("assessment_question_sources"."state" <> 'verified' or ("assessment_question_sources"."quote" is not null and "assessment_question_sources"."char_start" is not null and "assessment_question_sources"."char_end" is not null and "assessment_question_sources"."material_id" is not null)),
	CONSTRAINT "assessment_question_sources_removed_chk" CHECK ("assessment_question_sources"."state" <> 'source_removed' or ("assessment_question_sources"."quote" is null and "assessment_question_sources"."char_start" is null and "assessment_question_sources"."char_end" is null and "assessment_question_sources"."material_id" is null and "assessment_question_sources"."chunk_id" is null and "assessment_question_sources"."section_heading" is null))
);
--> statement-breakpoint
CREATE TABLE "assessment_question_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"question_id" uuid NOT NULL,
	"version_no" integer NOT NULL,
	"format" text NOT NULL,
	"difficulty" text NOT NULL,
	"prompt" text NOT NULL,
	"options" jsonb,
	"answer_key" jsonb NOT NULL,
	"explanation" text,
	"content_state" text DEFAULT 'live' NOT NULL,
	"validation" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assessment_question_versions_id_user_uq" UNIQUE("id","user_id"),
	CONSTRAINT "assessment_question_versions_no_uq" UNIQUE("question_id","version_no"),
	CONSTRAINT "assessment_question_versions_format_chk" CHECK ("assessment_question_versions"."format" in ('multiple_choice','true_false','short_answer')),
	CONSTRAINT "assessment_question_versions_difficulty_chk" CHECK ("assessment_question_versions"."difficulty" in ('easy','medium','hard')),
	CONSTRAINT "assessment_question_versions_state_chk" CHECK ("assessment_question_versions"."content_state" in ('live','scrubbed')),
	CONSTRAINT "assessment_question_versions_no_chk" CHECK ("assessment_question_versions"."version_no" >= 1),
	CONSTRAINT "assessment_question_versions_live_chk" CHECK ("assessment_question_versions"."content_state" <> 'live' or char_length("assessment_question_versions"."prompt") between 1 and 2000),
	CONSTRAINT "assessment_question_versions_scrubbed_chk" CHECK ("assessment_question_versions"."content_state" <> 'scrubbed' or ("assessment_question_versions"."prompt" = '' and "assessment_question_versions"."options" is null and "assessment_question_versions"."answer_key" = '{}'::jsonb and "assessment_question_versions"."explanation" is null))
);
--> statement-breakpoint
CREATE TABLE "assessment_questions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"concept_id" uuid NOT NULL,
	"concept_name" text NOT NULL,
	"origin" text NOT NULL,
	"generator_version" text NOT NULL,
	"status" text DEFAULT 'validated' NOT NULL,
	"retired_reason" text,
	"flag_reason" text,
	"retired_at" timestamp with time zone,
	"current_version_no" integer DEFAULT 1 NOT NULL,
	"dedupe_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assessment_questions_id_user_uq" UNIQUE("id","user_id"),
	CONSTRAINT "assessment_questions_dedupe_uq" UNIQUE("user_id","subject_id","dedupe_key"),
	CONSTRAINT "assessment_questions_origin_chk" CHECK ("assessment_questions"."origin" in ('rule_based','ai','manual')),
	CONSTRAINT "assessment_questions_status_chk" CHECK ("assessment_questions"."status" in ('validated','retired')),
	CONSTRAINT "assessment_questions_reason_chk" CHECK ("assessment_questions"."retired_reason" is null or "assessment_questions"."retired_reason" in ('quality_flag','invalid','source_removed','source_changed','concept_removed','superseded')),
	CONSTRAINT "assessment_questions_retired_chk" CHECK (("assessment_questions"."status" = 'retired') = ("assessment_questions"."retired_reason" is not null)),
	CONSTRAINT "assessment_questions_flag_chk" CHECK ("assessment_questions"."flag_reason" is null or "assessment_questions"."flag_reason" in ('incorrect','unclear','not_in_materials','other')),
	CONSTRAINT "assessment_questions_version_chk" CHECK ("assessment_questions"."current_version_no" >= 1)
);
--> statement-breakpoint
CREATE TABLE "assessments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"origin_type" text DEFAULT 'learner' NOT NULL,
	"origin_id" uuid,
	"title" text NOT NULL,
	"size" integer NOT NULL,
	"concepts" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assessments_id_user_uq" UNIQUE("id","user_id"),
	CONSTRAINT "assessments_kind_chk" CHECK ("assessments"."kind" in ('practice','check','follow_up','retention_check')),
	CONSTRAINT "assessments_origin_chk" CHECK ("assessments"."origin_type" in ('learner','recommendation','review_session')),
	CONSTRAINT "assessments_size_chk" CHECK ("assessments"."size" between 1 and 20),
	CONSTRAINT "assessments_title_chk" CHECK (char_length("assessments"."title") between 1 and 200)
);
--> statement-breakpoint
ALTER TABLE "assessment_answers" ADD CONSTRAINT "assessment_answers_attempt_fk" FOREIGN KEY ("attempt_id","user_id") REFERENCES "public"."assessment_attempts"("id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assessment_answers" ADD CONSTRAINT "assessment_answers_question_fk" FOREIGN KEY ("question_id","user_id") REFERENCES "public"."assessment_questions"("id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assessment_answers" ADD CONSTRAINT "assessment_answers_version_fk" FOREIGN KEY ("question_version_id","user_id") REFERENCES "public"."assessment_question_versions"("id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assessment_answers" ADD CONSTRAINT "assessment_answers_subject_fk" FOREIGN KEY ("subject_id","user_id") REFERENCES "public"."subjects"("id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assessment_attempts" ADD CONSTRAINT "assessment_attempts_assessment_fk" FOREIGN KEY ("assessment_id","user_id") REFERENCES "public"."assessments"("id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assessment_attempts" ADD CONSTRAINT "assessment_attempts_subject_fk" FOREIGN KEY ("subject_id","user_id") REFERENCES "public"."subjects"("id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assessment_evidence" ADD CONSTRAINT "assessment_evidence_attempt_fk" FOREIGN KEY ("attempt_id","user_id") REFERENCES "public"."assessment_attempts"("id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assessment_evidence" ADD CONSTRAINT "assessment_evidence_assessment_fk" FOREIGN KEY ("assessment_id","user_id") REFERENCES "public"."assessments"("id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assessment_evidence" ADD CONSTRAINT "assessment_evidence_answer_fk" FOREIGN KEY ("answer_id","user_id") REFERENCES "public"."assessment_answers"("id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assessment_evidence" ADD CONSTRAINT "assessment_evidence_subject_fk" FOREIGN KEY ("subject_id","user_id") REFERENCES "public"."subjects"("id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assessment_items" ADD CONSTRAINT "assessment_items_assessment_fk" FOREIGN KEY ("assessment_id","user_id") REFERENCES "public"."assessments"("id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assessment_items" ADD CONSTRAINT "assessment_items_question_fk" FOREIGN KEY ("question_id","user_id") REFERENCES "public"."assessment_questions"("id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assessment_items" ADD CONSTRAINT "assessment_items_version_fk" FOREIGN KEY ("question_version_id","user_id") REFERENCES "public"."assessment_question_versions"("id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assessment_items" ADD CONSTRAINT "assessment_items_subject_fk" FOREIGN KEY ("subject_id","user_id") REFERENCES "public"."subjects"("id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assessment_question_sources" ADD CONSTRAINT "assessment_question_sources_owner_fk" FOREIGN KEY ("version_id","user_id") REFERENCES "public"."assessment_question_versions"("id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assessment_question_sources" ADD CONSTRAINT "assessment_question_sources_subject_fk" FOREIGN KEY ("subject_id","user_id") REFERENCES "public"."subjects"("id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assessment_question_versions" ADD CONSTRAINT "assessment_question_versions_owner_fk" FOREIGN KEY ("question_id","user_id") REFERENCES "public"."assessment_questions"("id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assessment_question_versions" ADD CONSTRAINT "assessment_question_versions_subject_fk" FOREIGN KEY ("subject_id","user_id") REFERENCES "public"."subjects"("id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assessment_questions" ADD CONSTRAINT "assessment_questions_subject_owner_fk" FOREIGN KEY ("subject_id","user_id") REFERENCES "public"."subjects"("id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assessments" ADD CONSTRAINT "assessments_subject_owner_fk" FOREIGN KEY ("subject_id","user_id") REFERENCES "public"."subjects"("id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "assessment_answers_question_idx" ON "assessment_answers" USING btree ("user_id","question_id");--> statement-breakpoint
CREATE UNIQUE INDEX "assessment_attempts_open_uq" ON "assessment_attempts" USING btree ("assessment_id") WHERE "assessment_attempts"."status" = 'in_progress';--> statement-breakpoint
CREATE INDEX "assessment_attempts_subject_idx" ON "assessment_attempts" USING btree ("user_id","subject_id","started_at");--> statement-breakpoint
CREATE INDEX "assessment_evidence_concept_idx" ON "assessment_evidence" USING btree ("user_id","subject_id","concept_id","seq");--> statement-breakpoint
CREATE INDEX "assessment_evidence_subject_idx" ON "assessment_evidence" USING btree ("user_id","subject_id","seq");--> statement-breakpoint
CREATE INDEX "assessment_evidence_question_idx" ON "assessment_evidence" USING btree ("question_id");--> statement-breakpoint
CREATE UNIQUE INDEX "assessment_question_sources_role_uq" ON "assessment_question_sources" USING btree ("version_id","role");--> statement-breakpoint
CREATE INDEX "assessment_question_sources_material_idx" ON "assessment_question_sources" USING btree ("user_id","material_id");--> statement-breakpoint
CREATE INDEX "assessment_questions_concept_idx" ON "assessment_questions" USING btree ("user_id","subject_id","concept_id","status");--> statement-breakpoint
CREATE INDEX "assessments_subject_idx" ON "assessments" USING btree ("user_id","subject_id","created_at");--> statement-breakpoint
-- Hand-written (kept by the integration owner; re-check after any regeneration): a question version is immutable. The only change allowed is live -> scrubbed (the check constraint then demands the content be cleared).
CREATE FUNCTION "assessment_question_versions_immutable"() RETURNS trigger AS $$
BEGIN
  IF NEW."id" <> OLD."id" OR NEW."user_id" <> OLD."user_id" OR NEW."subject_id" <> OLD."subject_id" OR NEW."question_id" <> OLD."question_id"
     OR NEW."version_no" <> OLD."version_no" OR NEW."format" <> OLD."format" OR NEW."difficulty" <> OLD."difficulty"
     OR NEW."validation" IS DISTINCT FROM OLD."validation" OR NEW."created_at" <> OLD."created_at" THEN
    RAISE EXCEPTION 'assessment_question_versions rows are immutable (only live -> scrubbed is allowed)';
  END IF;
  IF OLD."content_state" = 'scrubbed' THEN
    IF NEW."content_state" <> 'scrubbed' OR NEW."prompt" IS DISTINCT FROM OLD."prompt" OR NEW."options" IS DISTINCT FROM OLD."options"
       OR NEW."answer_key" IS DISTINCT FROM OLD."answer_key" OR NEW."explanation" IS DISTINCT FROM OLD."explanation" THEN
      RAISE EXCEPTION 'a scrubbed question version cannot change';
    END IF;
  ELSIF NEW."content_state" = 'live' THEN
    IF NEW."prompt" IS DISTINCT FROM OLD."prompt" OR NEW."options" IS DISTINCT FROM OLD."options"
       OR NEW."answer_key" IS DISTINCT FROM OLD."answer_key" OR NEW."explanation" IS DISTINCT FROM OLD."explanation" THEN
      RAISE EXCEPTION 'a live question version cannot change; create a new version instead';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER "assessment_question_versions_immutable_trg" BEFORE UPDATE ON "assessment_question_versions" FOR EACH ROW EXECUTE FUNCTION "assessment_question_versions_immutable"();
--> statement-breakpoint
-- Hand-written: evidence is immutable. The only change allowed is setting an exclusion once (never changed, never cleared).
CREATE FUNCTION "assessment_evidence_immutable"() RETURNS trigger AS $$
BEGIN
  IF (to_jsonb(NEW) - 'excluded_reason' - 'excluded_at') <> (to_jsonb(OLD) - 'excluded_reason' - 'excluded_at') THEN
    RAISE EXCEPTION 'assessment_evidence rows are immutable (only an exclusion may be set)';
  END IF;
  IF OLD."excluded_reason" IS NOT NULL AND (NEW."excluded_reason" IS DISTINCT FROM OLD."excluded_reason" OR NEW."excluded_at" IS DISTINCT FROM OLD."excluded_at") THEN
    RAISE EXCEPTION 'an evidence exclusion cannot be changed or cleared';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER "assessment_evidence_immutable_trg" BEFORE UPDATE ON "assessment_evidence" FOR EACH ROW EXECUTE FUNCTION "assessment_evidence_immutable"();
--> statement-breakpoint
-- Hand-written: no direct delete of evidence. Only a cascade (subject or account deletion) runs at trigger depth 2 or more.
CREATE FUNCTION "assessment_evidence_no_direct_delete"() RETURNS trigger AS $$
BEGIN
  IF pg_trigger_depth() < 2 THEN
    RAISE EXCEPTION 'assessment_evidence rows cannot be deleted directly (they are removed only when their subject is deleted)';
  END IF;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER "assessment_evidence_no_direct_delete_trg" BEFORE DELETE ON "assessment_evidence" FOR EACH ROW EXECUTE FUNCTION "assessment_evidence_no_direct_delete"();
