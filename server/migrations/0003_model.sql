CREATE TABLE "learned_examples" (
	"id" serial PRIMARY KEY NOT NULL,
	"message_id" text NOT NULL,
	"from_name" text DEFAULT '' NOT NULL,
	"from_address" text NOT NULL,
	"subject" text DEFAULT '' NOT NULL,
	"snippet" text DEFAULT '' NOT NULL,
	"category" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "learned_examples_message_id_unique" UNIQUE("message_id")
);
--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "left_inbox_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "classify_status" text DEFAULT 'skipped' NOT NULL;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "classify_attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "classified_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "classified_with" text;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "model_category" text;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "confidence" double precision;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "summary" text;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "priority" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "deadline" date;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "amount_value" numeric(14, 2);--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "amount_currency" text;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "extracted" jsonb;--> statement-breakpoint
ALTER TABLE "sync_state" ADD COLUMN "model_problem_code" text;--> statement-breakpoint
ALTER TABLE "sync_state" ADD COLUMN "model_problem_message" text;--> statement-breakpoint
ALTER TABLE "sync_state" ADD COLUMN "model_problem_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "sync_state" ADD COLUMN "model_ready" text;--> statement-breakpoint
ALTER TABLE "sync_state" ADD COLUMN "model_checked_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "learned_examples_created_idx" ON "learned_examples" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "messages_classify_idx" ON "messages" USING btree ("classify_status","received_at");--> statement-breakpoint
-- Mail already out of the inbox starts its retention period now.
UPDATE "messages" SET "left_inbox_at" = "synced_at" WHERE "in_inbox" = false;--> statement-breakpoint
-- Mail already in the inbox is read by the model as on a first run: what rules couldn't sort, and
-- the categories that need a summary or flags. Mail sorted by hand is left alone.
UPDATE "messages" SET "classify_status" = 'pending'
WHERE "in_inbox" = true
  AND "category_set_by" IS DISTINCT FROM 'user'
  AND NOT ('SPAM' = ANY("label_ids"))
  AND ("category" IS NULL OR "category" IN ('needs_you', 'bills', 'security', 'receipts'));
