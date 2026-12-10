CREATE TABLE "learner_concept_states" (
	"user_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"concept_id" uuid NOT NULL,
	"concept_name" text NOT NULL,
	"state" text NOT NULL,
	"policy_version" integer NOT NULL,
	"derivation" jsonb NOT NULL,
	"explanation" jsonb NOT NULL,
	"conflicting" boolean DEFAULT false NOT NULL,
	"observed_answers" integer DEFAULT 0 NOT NULL,
	"evidence_seq_through" bigint DEFAULT 0 NOT NULL,
	"last_evidence_at" timestamp with time zone,
	"computed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "learner_concept_states_pk" PRIMARY KEY("user_id","concept_id"),
	CONSTRAINT "learner_concept_states_state_chk" CHECK ("learner_concept_states"."state" in ('not_assessed','partial','demonstrated','suspected_gap')),
	CONSTRAINT "learner_concept_states_observed_chk" CHECK ("learner_concept_states"."observed_answers" >= 0),
	CONSTRAINT "learner_concept_states_policy_chk" CHECK ("learner_concept_states"."policy_version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "learner_state_transitions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"concept_id" uuid NOT NULL,
	"concept_name" text NOT NULL,
	"from_state" text,
	"to_state" text NOT NULL,
	"policy_version" integer NOT NULL,
	"reason" text NOT NULL,
	"evidence_seq" bigint DEFAULT 0 NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "learner_state_transitions_from_chk" CHECK ("learner_state_transitions"."from_state" is null or "learner_state_transitions"."from_state" in ('not_assessed','partial','demonstrated','suspected_gap')),
	CONSTRAINT "learner_state_transitions_to_chk" CHECK ("learner_state_transitions"."to_state" in ('not_assessed','partial','demonstrated','suspected_gap')),
	CONSTRAINT "learner_state_transitions_reason_chk" CHECK ("learner_state_transitions"."reason" in ('new_evidence','policy_recompute','question_retired','concept_changed','reconcile')),
	CONSTRAINT "learner_state_transitions_policy_chk" CHECK ("learner_state_transitions"."policy_version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "misconception_patterns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"pattern_key" text NOT NULL,
	"kind" text NOT NULL,
	"concept_id" uuid NOT NULL,
	"related_concept_id" uuid,
	"question_id" uuid,
	"occurrences" integer NOT NULL,
	"sittings" integer NOT NULL,
	"first_seen_at" timestamp with time zone NOT NULL,
	"last_seen_at" timestamp with time zone NOT NULL,
	"evidence_ids" jsonb NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"resolved_at" timestamp with time zone,
	CONSTRAINT "misconception_patterns_key_uq" UNIQUE("user_id","pattern_key"),
	CONSTRAINT "misconception_patterns_kind_chk" CHECK ("misconception_patterns"."kind" in ('repeated_wrong_question','confused_with')),
	CONSTRAINT "misconception_patterns_status_chk" CHECK ("misconception_patterns"."status" in ('active','resolved')),
	CONSTRAINT "misconception_patterns_counts_chk" CHECK ("misconception_patterns"."occurrences" >= 1 and "misconception_patterns"."sittings" >= 1),
	CONSTRAINT "misconception_patterns_evidence_chk" CHECK (jsonb_typeof("misconception_patterns"."evidence_ids") = 'array' and jsonb_array_length("misconception_patterns"."evidence_ids") <= 10)
);
--> statement-breakpoint
ALTER TABLE "learner_concept_states" ADD CONSTRAINT "learner_concept_states_subject_owner_fk" FOREIGN KEY ("subject_id","user_id") REFERENCES "public"."subjects"("id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learner_state_transitions" ADD CONSTRAINT "learner_state_transitions_subject_owner_fk" FOREIGN KEY ("subject_id","user_id") REFERENCES "public"."subjects"("id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "misconception_patterns" ADD CONSTRAINT "misconception_patterns_subject_owner_fk" FOREIGN KEY ("subject_id","user_id") REFERENCES "public"."subjects"("id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "learner_concept_states_subject_idx" ON "learner_concept_states" USING btree ("user_id","subject_id","state");--> statement-breakpoint
CREATE INDEX "learner_state_transitions_subject_idx" ON "learner_state_transitions" USING btree ("user_id","subject_id","at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "learner_state_transitions_concept_idx" ON "learner_state_transitions" USING btree ("user_id","concept_id","at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "misconception_patterns_subject_idx" ON "misconception_patterns" USING btree ("user_id","subject_id","status");--> statement-breakpoint
-- Hand-written (kept by the integration owner; re-check after any regeneration): learner_state_transitions is APPEND-ONLY.
-- UPDATE is always refused. DELETE is allowed only while the owning subject is being deleted (the cascade from subjects, including a
-- user's deletion); a direct DELETE is refused. History is never edited and never trimmed by application code.
CREATE FUNCTION "learner_state_transitions_append_only"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'learner_state_transitions rows are append-only';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "subjects" s WHERE s."id" = OLD."subject_id" AND s."user_id" = OLD."user_id") THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'learner_state_transitions rows can only be removed with their subject';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER "learner_state_transitions_append_only_trg" BEFORE UPDATE OR DELETE ON "learner_state_transitions" FOR EACH ROW EXECUTE FUNCTION "learner_state_transitions_append_only"();
