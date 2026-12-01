CREATE TABLE "unsubscribe_senders" (
	"address" text PRIMARY KEY NOT NULL,
	"status" text NOT NULL,
	"method" text,
	"decided_at" timestamp with time zone DEFAULT now() NOT NULL,
	"snoozed_until" timestamp with time zone
);
