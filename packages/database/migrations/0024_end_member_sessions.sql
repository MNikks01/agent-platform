ALTER TABLE "workspace_member" ADD COLUMN "sessions_valid_from" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "workspace_member" ADD COLUMN "sessions_ended_by" text;