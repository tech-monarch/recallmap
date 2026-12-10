CREATE TABLE "learning_event_deliveries" (
	"event_id" bigint NOT NULL,
	"consumer" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"locked_until" timestamp with time zone,
	"last_error" text,
	"done_at" timestamp with time zone,
	CONSTRAINT "learning_event_deliveries_pk" PRIMARY KEY("event_id","consumer"),
	CONSTRAINT "learning_event_deliveries_status_chk" CHECK ("learning_event_deliveries"."status" in ('pending','done','dead')),
	CONSTRAINT "learning_event_deliveries_consumer_chk" CHECK ("learning_event_deliveries"."consumer" in ('b7','b8','b9'))
);
--> statement-breakpoint
CREATE TABLE "learning_events" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "learning_events_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"user_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"type" text NOT NULL,
	"schema_version" integer DEFAULT 1 NOT NULL,
	"payload" jsonb NOT NULL,
	"dedupe_key" text,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "learning_events_dedupe_uq" UNIQUE("user_id","dedupe_key"),
	CONSTRAINT "learning_events_type_chk" CHECK (char_length("learning_events"."type") between 3 and 60)
);
--> statement-breakpoint
CREATE TABLE "policy_versions" (
	"kind" text NOT NULL,
	"version" integer NOT NULL,
	"config" jsonb NOT NULL,
	"config_hash" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "policy_versions_pk" PRIMARY KEY("kind","version"),
	CONSTRAINT "policy_versions_hash_uq" UNIQUE("kind","config_hash"),
	CONSTRAINT "policy_versions_kind_chk" CHECK ("policy_versions"."kind" in ('learner_state','recommendation','retention')),
	CONSTRAINT "policy_versions_status_chk" CHECK ("policy_versions"."status" in ('draft','active','retired')),
	CONSTRAINT "policy_versions_version_chk" CHECK ("policy_versions"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "learning_event_deliveries" ADD CONSTRAINT "learning_event_deliveries_event_id_learning_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."learning_events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_events" ADD CONSTRAINT "learning_events_subject_owner_fk" FOREIGN KEY ("subject_id","user_id") REFERENCES "public"."subjects"("id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "learning_event_deliveries_due_idx" ON "learning_event_deliveries" USING btree ("consumer","status","next_attempt_at");--> statement-breakpoint
CREATE INDEX "learning_events_user_idx" ON "learning_events" USING btree ("user_id","id");--> statement-breakpoint
-- Hand-written (kept by the integration owner): a policy snapshot is immutable except for its status moving forward.
CREATE FUNCTION "policy_versions_immutable"() RETURNS trigger AS $$
BEGIN
  IF NEW."kind" <> OLD."kind" OR NEW."version" <> OLD."version" OR NEW."config" <> OLD."config" OR NEW."config_hash" <> OLD."config_hash" OR NEW."created_at" <> OLD."created_at" THEN
    RAISE EXCEPTION 'policy_versions rows are immutable (only status may change)';
  END IF;
  IF OLD."status" = 'retired' AND NEW."status" <> 'retired' THEN
    RAISE EXCEPTION 'a retired policy version cannot be reactivated';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER "policy_versions_immutable_trg" BEFORE UPDATE ON "policy_versions" FOR EACH ROW EXECUTE FUNCTION "policy_versions_immutable"();
