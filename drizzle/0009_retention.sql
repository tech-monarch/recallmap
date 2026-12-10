CREATE TABLE "review_outcomes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"concept_id" uuid NOT NULL,
	"outcome" text NOT NULL,
	"mean_score" numeric(4, 3) NOT NULL,
	"evidence_count" integer NOT NULL,
	"rung_before" integer NOT NULL,
	"rung_after" integer NOT NULL,
	"due_before" timestamp with time zone,
	"next_due_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "review_outcomes_session_concept_uq" UNIQUE("session_id","concept_id"),
	CONSTRAINT "review_outcomes_outcome_chk" CHECK ("review_outcomes"."outcome" in ('recalled','partial','forgot')),
	CONSTRAINT "review_outcomes_score_chk" CHECK ("review_outcomes"."mean_score" between 0 and 1),
	CONSTRAINT "review_outcomes_count_chk" CHECK ("review_outcomes"."evidence_count" >= 1),
	CONSTRAINT "review_outcomes_rung_chk" CHECK ("review_outcomes"."rung_before" between 0 and 6 and "review_outcomes"."rung_after" between 0 and 6)
);
--> statement-breakpoint
CREATE TABLE "review_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"assessment_id" uuid NOT NULL,
	"attempt_id" uuid NOT NULL,
	"concept_ids" jsonb NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	CONSTRAINT "review_sessions_id_user_uq" UNIQUE("id","user_id"),
	CONSTRAINT "review_sessions_assessment_uq" UNIQUE("user_id","assessment_id"),
	CONSTRAINT "review_sessions_status_chk" CHECK ("review_sessions"."status" in ('open','completed','closed')),
	CONSTRAINT "review_sessions_concepts_chk" CHECK (jsonb_typeof("review_sessions"."concept_ids") = 'array' and jsonb_array_length("review_sessions"."concept_ids") between 1 and 10),
	CONSTRAINT "review_sessions_completed_chk" CHECK ("review_sessions"."status" <> 'completed' or "review_sessions"."completed_at" is not null)
);
--> statement-breakpoint
CREATE TABLE "revision_status" (
	"user_id" uuid NOT NULL,
	"concept_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"concept_name" text NOT NULL,
	"status" text DEFAULT 'not_scheduled' NOT NULL,
	"enrolment" text DEFAULT 'auto' NOT NULL,
	"rung" integer DEFAULT 0 NOT NULL,
	"interval_days" integer DEFAULT 0 NOT NULL,
	"due_at" timestamp with time zone,
	"force_due" boolean DEFAULT false NOT NULL,
	"paused_reason" text,
	"last_reviewed_at" timestamp with time zone,
	"lapses" integer DEFAULT 0 NOT NULL,
	"policy_version" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "revision_status_pk" PRIMARY KEY("user_id","concept_id"),
	CONSTRAINT "revision_status_status_chk" CHECK ("revision_status"."status" in ('not_scheduled','scheduled')),
	CONSTRAINT "revision_status_enrolment_chk" CHECK ("revision_status"."enrolment" in ('auto','manual','opted_out')),
	CONSTRAINT "revision_status_paused_reason_chk" CHECK ("revision_status"."paused_reason" is null or "revision_status"."paused_reason" in ('suspected_gap','concept_removed','opted_out')),
	CONSTRAINT "revision_status_rung_chk" CHECK ("revision_status"."rung" between 0 and 6),
	CONSTRAINT "revision_status_interval_chk" CHECK ("revision_status"."interval_days" >= 0),
	CONSTRAINT "revision_status_lapses_chk" CHECK ("revision_status"."lapses" >= 0),
	CONSTRAINT "revision_status_policy_chk" CHECK ("revision_status"."policy_version" >= 1),
	CONSTRAINT "revision_status_name_chk" CHECK (char_length("revision_status"."concept_name") between 1 and 200),
	CONSTRAINT "revision_status_scheduled_due_chk" CHECK ("revision_status"."status" <> 'scheduled' or "revision_status"."due_at" is not null)
);
--> statement-breakpoint
ALTER TABLE "review_outcomes" ADD CONSTRAINT "review_outcomes_session_owner_fk" FOREIGN KEY ("session_id","user_id") REFERENCES "public"."review_sessions"("id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_outcomes" ADD CONSTRAINT "review_outcomes_subject_owner_fk" FOREIGN KEY ("subject_id","user_id") REFERENCES "public"."subjects"("id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_sessions" ADD CONSTRAINT "review_sessions_subject_owner_fk" FOREIGN KEY ("subject_id","user_id") REFERENCES "public"."subjects"("id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "revision_status" ADD CONSTRAINT "revision_status_subject_owner_fk" FOREIGN KEY ("subject_id","user_id") REFERENCES "public"."subjects"("id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "review_outcomes_concept_idx" ON "review_outcomes" USING btree ("user_id","subject_id","concept_id","created_at");--> statement-breakpoint
CREATE INDEX "review_sessions_subject_idx" ON "review_sessions" USING btree ("user_id","subject_id","status","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "review_sessions_one_open_uq" ON "review_sessions" USING btree ("user_id","subject_id") WHERE "review_sessions"."status" = 'open';--> statement-breakpoint
CREATE INDEX "revision_status_due_idx" ON "revision_status" USING btree ("user_id","subject_id","status","due_at");
