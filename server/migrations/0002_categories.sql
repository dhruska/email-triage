CREATE TABLE "sender_rules" (
	"match" text PRIMARY KEY NOT NULL,
	"category" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "vip_senders" (
	"match" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "category" text;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "category_rule" text;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "category_set_by" text;--> statement-breakpoint
CREATE INDEX "messages_category_idx" ON "messages" USING btree ("category");