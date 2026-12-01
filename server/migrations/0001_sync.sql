CREATE TABLE "messages" (
	"id" text PRIMARY KEY NOT NULL,
	"thread_id" text NOT NULL,
	"from_name" text DEFAULT '' NOT NULL,
	"from_address" text DEFAULT '' NOT NULL,
	"to_header" text DEFAULT '' NOT NULL,
	"subject" text DEFAULT '' NOT NULL,
	"snippet" text DEFAULT '' NOT NULL,
	"received_at" timestamp with time zone NOT NULL,
	"label_ids" text[] DEFAULT '{}'::text[] NOT NULL,
	"in_inbox" boolean NOT NULL,
	"unread" boolean NOT NULL,
	"list_unsubscribe" text,
	"list_unsubscribe_post" text,
	"list_id" text,
	"precedence" text,
	"auto_submitted" text,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sync_state" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"account" text,
	"history_id" text,
	"full_sync_needed" boolean DEFAULT true NOT NULL,
	"backfill_total" integer DEFAULT 0 NOT NULL,
	"backfill_done" integer DEFAULT 0 NOT NULL,
	"backfill_started_at" timestamp with time zone,
	"backfill_finished_at" timestamp with time zone,
	"last_synced_at" timestamp with time zone,
	"problem_code" text,
	"problem_message" text,
	"problem_at" timestamp with time zone,
	CONSTRAINT "sync_state_one_row" CHECK ("sync_state"."id" = 1)
);
--> statement-breakpoint
CREATE INDEX "messages_inbox_idx" ON "messages" USING btree ("in_inbox","received_at");--> statement-breakpoint
CREATE INDEX "messages_from_idx" ON "messages" USING btree ("from_address");