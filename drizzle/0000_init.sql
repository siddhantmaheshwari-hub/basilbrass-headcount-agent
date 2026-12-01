CREATE TABLE "activity" (
	"id" serial PRIMARY KEY NOT NULL,
	"event_id" integer NOT NULL,
	"guest_id" integer,
	"kind" text NOT NULL,
	"message" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ai_cache" (
	"key" text PRIMARY KEY NOT NULL,
	"result" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ai_calls" (
	"id" serial PRIMARY KEY NOT NULL,
	"event_id" integer,
	"guest_id" integer,
	"inbound_id" integer,
	"model" text NOT NULL,
	"prompt_version" text NOT NULL,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"latency_ms" integer DEFAULT 0 NOT NULL,
	"cost_inr" real DEFAULT 0 NOT NULL,
	"cached" boolean DEFAULT false NOT NULL,
	"ok" boolean DEFAULT true NOT NULL,
	"error" text,
	"result" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "email_log" (
	"id" serial PRIMARY KEY NOT NULL,
	"event_id" integer,
	"guest_id" integer,
	"upload_id" integer,
	"dedupe_key" text NOT NULL,
	"type" text NOT NULL,
	"to_addr" text NOT NULL,
	"reply_to" text,
	"subject" text NOT NULL,
	"body_text" text NOT NULL,
	"message_id" text NOT NULL,
	"status" text DEFAULT 'sending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"error" text,
	"sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "events" (
	"id" serial PRIMARY KEY NOT NULL,
	"event_code" text NOT NULL,
	"name" text NOT NULL,
	"venue_capacity" integer NOT NULL,
	"host_email" text NOT NULL,
	"reminder_gap_minutes" integer NOT NULL,
	"rsvp_window_minutes" integer NOT NULL,
	"status" text DEFAULT 'validated' NOT NULL,
	"upload_id" integer,
	"warnings" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"invites_started_at" timestamp with time zone,
	"window_closes_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"final_report" text,
	"final_total" integer,
	"ai_call_count" integer DEFAULT 0 NOT NULL,
	"ai_paused" boolean DEFAULT false NOT NULL,
	"actual_turnout" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "guests" (
	"id" serial PRIMARY KEY NOT NULL,
	"event_id" integer NOT NULL,
	"guest_code" text NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"vip" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'pending_invite' NOT NULL,
	"plus_ones" integer DEFAULT 0 NOT NULL,
	"dietary" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"replied_at" timestamp with time zone,
	"first_reply_at" timestamp with time zone,
	"reminders_sent" integer DEFAULT 0 NOT NULL,
	"clarifications_sent" integer DEFAULT 0 NOT NULL,
	"emails_sent" integer DEFAULT 0 NOT NULL,
	"last_emailed_at" timestamp with time zone,
	"do_not_contact" boolean DEFAULT false NOT NULL,
	"undeliverable" boolean DEFAULT false NOT NULL,
	"final_status" text,
	"seats" integer DEFAULT 0 NOT NULL,
	"ai_confidence" real,
	"ai_evidence" text,
	"last_reply_excerpt" text,
	"last_reply_at" timestamp with time zone,
	"needs_review" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "inbound_messages" (
	"id" serial PRIMARY KEY NOT NULL,
	"dedupe_key" text NOT NULL,
	"source" text NOT NULL,
	"message_id" text,
	"from_addr" text,
	"to_addrs" text,
	"subject" text,
	"in_reply_to" text,
	"references_hdr" text,
	"raw_text" text,
	"cleaned_text" text,
	"event_id" integer,
	"guest_id" integer,
	"matched_by" text,
	"kind" text DEFAULT 'reply' NOT NULL,
	"status" text DEFAULT 'received' NOT NULL,
	"result" jsonb,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"processed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "settings" (
	"key" text PRIMARY KEY NOT NULL,
	"value" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "unmatched_inbound" (
	"id" serial PRIMARY KEY NOT NULL,
	"inbound_id" integer NOT NULL,
	"from_addr" text,
	"subject" text,
	"snippet" text,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "uploads" (
	"id" serial PRIMARY KEY NOT NULL,
	"filename" text NOT NULL,
	"status" text NOT NULL,
	"event_code" text,
	"host_email" text,
	"errors" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"warnings" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"guest_count" integer DEFAULT 0 NOT NULL,
	"event_id" integer,
	"host_notified" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "activity_event_idx" ON "activity" USING btree ("event_id");--> statement-breakpoint
CREATE INDEX "ai_calls_event_idx" ON "ai_calls" USING btree ("event_id");--> statement-breakpoint
CREATE UNIQUE INDEX "email_log_dedupe_uq" ON "email_log" USING btree ("dedupe_key");--> statement-breakpoint
CREATE INDEX "email_log_message_id_idx" ON "email_log" USING btree ("message_id");--> statement-breakpoint
CREATE INDEX "email_log_event_idx" ON "email_log" USING btree ("event_id");--> statement-breakpoint
CREATE INDEX "events_status_idx" ON "events" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "guests_event_code_uq" ON "guests" USING btree ("event_id","guest_code");--> statement-breakpoint
CREATE INDEX "guests_email_idx" ON "guests" USING btree ("email");--> statement-breakpoint
CREATE UNIQUE INDEX "inbound_dedupe_uq" ON "inbound_messages" USING btree ("dedupe_key");--> statement-breakpoint
CREATE INDEX "inbound_message_id_idx" ON "inbound_messages" USING btree ("message_id");--> statement-breakpoint
CREATE INDEX "inbound_status_idx" ON "inbound_messages" USING btree ("status");