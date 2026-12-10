CREATE TABLE "conversation_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"conversation_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"ordinal" integer NOT NULL,
	"role" text NOT NULL,
	"intent" text DEFAULT 'ask' NOT NULL,
	"status" text DEFAULT 'ok' NOT NULL,
	"error_code" text,
	"text" text DEFAULT '' NOT NULL,
	"segments" jsonb,
	"grounding" text,
	"engine_kind" text,
	"engine_name" text,
	"model" text,
	"used_concepts" jsonb,
	"search_terms" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "conversation_messages_id_user_uq" UNIQUE("id","user_id"),
	CONSTRAINT "conversation_messages_ordinal_uq" UNIQUE("conversation_id","ordinal"),
	CONSTRAINT "conversation_messages_role_chk" CHECK ("conversation_messages"."role" in ('learner','companion')),
	CONSTRAINT "conversation_messages_intent_chk" CHECK ("conversation_messages"."intent" in ('ask','simpler','deeper','example','analogy','steps','prerequisites','related')),
	CONSTRAINT "conversation_messages_status_chk" CHECK ("conversation_messages"."status" in ('ok','failed')),
	CONSTRAINT "conversation_messages_engine_chk" CHECK ("conversation_messages"."engine_kind" is null or "conversation_messages"."engine_kind" in ('simulated','ai')),
	CONSTRAINT "conversation_messages_grounding_chk" CHECK ("conversation_messages"."grounding" is null or "conversation_messages"."grounding" in ('source','map_only','general','none')),
	CONSTRAINT "conversation_messages_learner_chk" CHECK ("conversation_messages"."role" <> 'learner' or ("conversation_messages"."status" = 'ok' and "conversation_messages"."segments" is null and "conversation_messages"."engine_kind" is null)),
	CONSTRAINT "conversation_messages_text_chk" CHECK (char_length("conversation_messages"."text") <= 20000)
);
--> statement-breakpoint
CREATE TABLE "conversations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"title" text NOT NULL,
	"focus_concept_id" uuid,
	"message_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_message_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "conversations_id_user_uq" UNIQUE("id","user_id"),
	CONSTRAINT "conversations_title_chk" CHECK (char_length("conversations"."title") between 1 and 120),
	CONSTRAINT "conversations_count_chk" CHECK ("conversations"."message_count" >= 0)
);
--> statement-breakpoint
CREATE TABLE "message_sources" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"message_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"label" integer NOT NULL,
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
	CONSTRAINT "message_sources_state_chk" CHECK ("message_sources"."state" in ('verified','unverifiable','source_removed')),
	CONSTRAINT "message_sources_label_chk" CHECK ("message_sources"."label" between 1 and 20),
	CONSTRAINT "message_sources_verified_chk" CHECK ("message_sources"."state" <> 'verified' or ("message_sources"."quote" is not null and "message_sources"."char_start" is not null and "message_sources"."char_end" is not null and "message_sources"."material_id" is not null)),
	CONSTRAINT "message_sources_removed_chk" CHECK ("message_sources"."state" <> 'source_removed' or ("message_sources"."quote" is null and "message_sources"."char_start" is null and "message_sources"."char_end" is null and "message_sources"."material_id" is null and "message_sources"."chunk_id" is null and "message_sources"."section_heading" is null))
);
--> statement-breakpoint
ALTER TABLE "conversation_messages" ADD CONSTRAINT "conversation_messages_owner_fk" FOREIGN KEY ("conversation_id","user_id") REFERENCES "public"."conversations"("id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_subject_owner_fk" FOREIGN KEY ("subject_id","user_id") REFERENCES "public"."subjects"("id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message_sources" ADD CONSTRAINT "message_sources_owner_fk" FOREIGN KEY ("message_id","user_id") REFERENCES "public"."conversation_messages"("id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "conversations_subject_idx" ON "conversations" USING btree ("user_id","subject_id","last_message_at");--> statement-breakpoint
CREATE UNIQUE INDEX "message_sources_label_uq" ON "message_sources" USING btree ("message_id","label");--> statement-breakpoint
CREATE INDEX "message_sources_material_idx" ON "message_sources" USING btree ("user_id","material_id");--> statement-breakpoint
CREATE INDEX "chunks_fts_idx" ON "chunks" USING gin (to_tsvector('english', "text"));