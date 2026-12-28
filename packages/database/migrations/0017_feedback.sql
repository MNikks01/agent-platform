CREATE TYPE "public"."feedback_problem" AS ENUM('WRONG_FINDING', 'MISSING_FINDING', 'WEAK_EVIDENCE', 'WRONG_PRIORITY', 'UNCLEAR', 'NOT_WHAT_I_ASKED');--> statement-breakpoint
CREATE TABLE "feedback" (
	"workspace_id" uuid NOT NULL,
	"execution_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"agent_id" text NOT NULL,
	"agent_version" text NOT NULL,
	"helpful" boolean NOT NULL,
	"accuracy" integer,
	"evidence" integer,
	"problems" "feedback_problem"[] NOT NULL,
	"comment" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "feedback_execution_id_user_id_pk" PRIMARY KEY("execution_id","user_id"),
	CONSTRAINT "feedback_ratings" CHECK (accuracy between 1 and 5 and evidence between 1 and 5)
);
--> statement-breakpoint
ALTER TABLE "feedback" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "feedback" ADD CONSTRAINT "feedback_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feedback" ADD CONSTRAINT "feedback_execution_id_agent_execution_id_fk" FOREIGN KEY ("execution_id") REFERENCES "public"."agent_execution"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feedback" ADD CONSTRAINT "feedback_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "feedback_workspace_idx" ON "feedback" USING btree ("workspace_id","updated_at");--> statement-breakpoint
CREATE POLICY "feedback_select" ON "feedback" AS PERMISSIVE FOR SELECT TO "platform_app" USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "feedback_insert" ON "feedback" AS PERMISSIVE FOR INSERT TO "platform_app" WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid and user_id = nullif(current_setting('app.user_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "feedback_update" ON "feedback" AS PERMISSIVE FOR UPDATE TO "platform_app" USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid and user_id = nullif(current_setting('app.user_id', true), '')::uuid);--> statement-breakpoint

GRANT SELECT, INSERT, UPDATE ON "feedback" TO platform_app;
