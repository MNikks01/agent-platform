CREATE TYPE "public"."agent_mode" AS ENUM('RESTRICTED', 'ADVISORY', 'ASSISTED', 'CONTROLLED');--> statement-breakpoint
ALTER TABLE "agent_settings" ADD COLUMN "mode" "agent_mode";