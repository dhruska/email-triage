ALTER TABLE "messages" ADD COLUMN "recruiter_status" text;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "recruiter_edited" boolean DEFAULT false NOT NULL;