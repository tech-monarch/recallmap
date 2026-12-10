CREATE TABLE "learning_goals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"title" text NOT NULL,
	"concept_ids" jsonb NOT NULL,
	"target_date" date,
	"status" text DEFAULT 'active' NOT NULL,
	"achieved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "learning_goals_title_chk" CHECK (char_length("learning_goals"."title") between 1 and 120),
	CONSTRAINT "learning_goals_status_chk" CHECK ("learning_goals"."status" in ('active','achieved','archived')),
	CONSTRAINT "learning_goals_concepts_chk" CHECK (jsonb_typeof("learning_goals"."concept_ids") = 'array' and jsonb_array_length("learning_goals"."concept_ids") between 1 and 30),
	CONSTRAINT "learning_goals_achieved_chk" CHECK ("learning_goals"."status" <> 'achieved' or "learning_goals"."achieved_at" is not null)
);
--> statement-breakpoint
CREATE TABLE "recommendations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"concept_id" uuid NOT NULL,
	"concept_name" text NOT NULL,
	"rule_code" text NOT NULL,
	"rank" integer NOT NULL,
	"title" text NOT NULL,
	"explanation" jsonb NOT NULL,
	"action" jsonb NOT NULL,
	"status" text DEFAULT 'offered' NOT NULL,
	"dismissed_reason" text,
	"suppress_until" timestamp with time zone,
	"facts_hash" text NOT NULL,
	"policy_version" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"acted_at" timestamp with time zone,
	CONSTRAINT "recommendations_rule_chk" CHECK ("recommendations"."rule_code" in ('R0_get_started','R1_prerequisite','R2_partial','R3_repeated_difficulty','R4_revision_due','R5_ready_to_proceed')),
	CONSTRAINT "recommendations_status_chk" CHECK ("recommendations"."status" in ('offered','accepted','dismissed','completed','expired','superseded')),
	CONSTRAINT "recommendations_reason_chk" CHECK ("recommendations"."dismissed_reason" is null or "recommendations"."dismissed_reason" in ('not_relevant','too_easy','already_know_this','not_now')),
	CONSTRAINT "recommendations_dismissed_chk" CHECK (("recommendations"."status" = 'dismissed') = ("recommendations"."dismissed_reason" is not null)),
	CONSTRAINT "recommendations_rank_chk" CHECK ("recommendations"."rank" >= 1),
	CONSTRAINT "recommendations_title_chk" CHECK (char_length("recommendations"."title") between 1 and 160)
);
--> statement-breakpoint
ALTER TABLE "learning_goals" ADD CONSTRAINT "learning_goals_subject_owner_fk" FOREIGN KEY ("subject_id","user_id") REFERENCES "public"."subjects"("id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recommendations" ADD CONSTRAINT "recommendations_subject_owner_fk" FOREIGN KEY ("subject_id","user_id") REFERENCES "public"."subjects"("id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "learning_goals_subject_idx" ON "learning_goals" USING btree ("user_id","subject_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "recommendations_live_uq" ON "recommendations" USING btree ("user_id","concept_id","rule_code") WHERE "recommendations"."status" in ('offered','accepted');--> statement-breakpoint
CREATE INDEX "recommendations_subject_idx" ON "recommendations" USING btree ("user_id","subject_id","status","rank");
