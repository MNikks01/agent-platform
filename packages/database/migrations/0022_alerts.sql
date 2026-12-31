CREATE TABLE "alert_incident" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"group_hash" text NOT NULL,
	"title" text NOT NULL,
	"alerts" jsonb NOT NULL,
	"notifications" integer DEFAULT 1 NOT NULL,
	"execution_id" uuid,
	"problem" text,
	"first_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "alert_incident" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "alert_source" (
	"workspace_id" uuid PRIMARY KEY NOT NULL,
	"key_hash" text NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "alert_source_key_hash_unique" UNIQUE("key_hash")
);
--> statement-breakpoint
ALTER TABLE "alert_source" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "alert_incident" ADD CONSTRAINT "alert_incident_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alert_incident" ADD CONSTRAINT "alert_incident_execution_id_agent_execution_id_fk" FOREIGN KEY ("execution_id") REFERENCES "public"."agent_execution"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alert_source" ADD CONSTRAINT "alert_source_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alert_source" ADD CONSTRAINT "alert_source_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "alert_incident_workspace_idx" ON "alert_incident" USING btree ("workspace_id","id");--> statement-breakpoint
CREATE INDEX "alert_incident_execution_idx" ON "alert_incident" USING btree ("execution_id");--> statement-breakpoint
CREATE UNIQUE INDEX "alert_incident_open_uq" ON "alert_incident" USING btree ("workspace_id","group_hash") WHERE resolved_at is null;--> statement-breakpoint
CREATE POLICY "alert_incident_all" ON "alert_incident" AS PERMISSIVE FOR ALL TO "platform_app" USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "alert_source_all" ON "alert_source" AS PERMISSIVE FOR ALL TO "platform_app" USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint

GRANT SELECT, INSERT, UPDATE, DELETE ON "alert_source", "alert_incident" TO platform_app;--> statement-breakpoint

-- Whose key this is. Alertmanager names no workspace, so row-level security could not find it.
CREATE FUNCTION find_alert_source(hash text) RETURNS TABLE (workspace uuid, person uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT s.workspace_id, s.created_by FROM public.alert_source s WHERE s.key_hash = hash
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION find_alert_source(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION find_alert_source(text) TO platform_app;
