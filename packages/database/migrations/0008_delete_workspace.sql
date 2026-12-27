-- The application cannot erase audit history or runs, table by table. It can only ask for a whole
-- workspace to go, as its owner. The check is made here, so no code path can go around it.
CREATE FUNCTION delete_workspace(doomed uuid) RETURNS text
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
  DELETE FROM public.integration WHERE workspace_id = doomed;
  DELETE FROM public.workspace_invitation WHERE workspace_id = doomed;
  DELETE FROM public.audit_log WHERE workspace_id = doomed;
  DELETE FROM public.workspace_member WHERE workspace_id = doomed;
  DELETE FROM public.workspace WHERE id = doomed;
  RETURN 'deleted';
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION delete_workspace(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION delete_workspace(uuid) TO platform_app;
