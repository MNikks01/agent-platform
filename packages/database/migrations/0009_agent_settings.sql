CREATE TABLE "agent_settings" (
	"workspace_id" uuid NOT NULL,
	"agent_id" text NOT NULL,
	"version" integer NOT NULL,
	"enabled" boolean NOT NULL,
	"model" text,
	"max_tokens" integer,
	"max_minutes" integer,
	"max_cost_usd" double precision,
	"changed_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_settings_workspace_id_agent_id_version_pk" PRIMARY KEY("workspace_id","agent_id","version")
);
--> statement-breakpoint
ALTER TABLE "agent_settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "agent_execution" ADD COLUMN "settings_version" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace" ADD COLUMN "budget_warned_for" text;--> statement-breakpoint
ALTER TABLE "agent_settings" ADD CONSTRAINT "agent_settings_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_settings" ADD CONSTRAINT "agent_settings_changed_by_user_id_fk" FOREIGN KEY ("changed_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "agent_settings_select" ON "agent_settings" AS PERMISSIVE FOR SELECT TO "platform_app" USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "agent_settings_insert" ON "agent_settings" AS PERMISSIVE FOR INSERT TO "platform_app" WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint

-- No update and no delete: every change stays, as its own version.
GRANT SELECT, INSERT ON "agent_settings" TO platform_app;--> statement-breakpoint

-- As before, and it takes the settings along. Replacing keeps who may call it.
CREATE OR REPLACE FUNCTION delete_workspace(doomed uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  caller uuid := nullif(current_setting('app.user_id', true), '')::uuid;
BEGIN
  -- New runs refer to this row, so they wait here and then fail.
  PERFORM 1 FROM public.workspace WHERE id = doomed FOR UPDATE;
  IF NOT EXISTS (
    SELECT 1 FROM public.workspace_member
    WHERE workspace_id = doomed AND user_id = caller AND role = 'OWNER'
  ) THEN
    RETURN 'not_owner';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.agent_execution
    WHERE workspace_id = doomed AND status IN ('QUEUED', 'RUNNING', 'WAITING_FOR_APPROVAL')
  ) THEN
    RETURN 'active';
  END IF;
  DELETE FROM public.approval WHERE workspace_id = doomed;
  DELETE FROM public.usage_record WHERE workspace_id = doomed;
  DELETE FROM public.tool_execution WHERE workspace_id = doomed;
  DELETE FROM public.execution_event WHERE workspace_id = doomed;
  DELETE FROM public.agent_execution WHERE workspace_id = doomed;
  DELETE FROM public.agent_settings WHERE workspace_id = doomed;
  DELETE FROM public.integration WHERE workspace_id = doomed;
  DELETE FROM public.workspace_invitation WHERE workspace_id = doomed;
  DELETE FROM public.audit_log WHERE workspace_id = doomed;
  DELETE FROM public.workspace_member WHERE workspace_id = doomed;
  DELETE FROM public.workspace WHERE id = doomed;
  RETURN 'deleted';
END $$;
