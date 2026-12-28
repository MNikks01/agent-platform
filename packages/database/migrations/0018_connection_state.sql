CREATE TABLE "integration_state" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"kind" "integration_kind" NOT NULL,
	"ok" boolean NOT NULL,
	"problem" text,
	"since" timestamp with time zone DEFAULT now() NOT NULL,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "integration_state" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "integration" ADD COLUMN "next_check_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "integration_state" ADD CONSTRAINT "integration_state_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_state" ADD CONSTRAINT "integration_state_integration_fk" FOREIGN KEY ("workspace_id","kind") REFERENCES "public"."integration"("workspace_id","kind") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "integration_state_idx" ON "integration_state" USING btree ("workspace_id","kind","id");--> statement-breakpoint
CREATE POLICY "integration_state_all" ON "integration_state" AS PERMISSIVE FOR ALL TO "platform_app" USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint

GRANT SELECT, INSERT, UPDATE, DELETE ON "integration_state" TO platform_app;--> statement-breakpoint

-- Hands out connections whose turn it is, across workspaces, and books their next turn at once, so that
-- two workers never check the same one. It returns no address and no credential.
CREATE FUNCTION claim_connection_checks(max_checks integer) RETURNS TABLE (workspace uuid, system integration_kind)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  UPDATE public.integration i SET next_check_at = now() + interval '5 minutes'
  FROM (
    SELECT workspace_id, kind FROM public.integration
    WHERE next_check_at <= now()
    ORDER BY next_check_at LIMIT max_checks
    FOR UPDATE SKIP LOCKED
  ) due
  WHERE i.workspace_id = due.workspace_id AND i.kind = due.kind
  RETURNING i.workspace_id, i.kind
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION claim_connection_checks(integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION claim_connection_checks(integer) TO platform_app;
