GRANT SELECT, INSERT, UPDATE ON "agent_execution", "tool_execution", "approval" TO platform_app;--> statement-breakpoint
GRANT SELECT, INSERT ON "execution_event", "usage_record" TO platform_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "email_outbox" TO platform_app;--> statement-breakpoint

-- The lifecycle, enforced where no code path can go around it. A test compares this with
-- TRANSITIONS in packages/agent-runtime/src/lifecycle.ts.
CREATE FUNCTION check_execution_transition() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = OLD.status THEN
    IF OLD.finished_at IS NOT NULL THEN
      RAISE EXCEPTION 'execution % has finished', OLD.id USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NOT (CASE OLD.status
    WHEN 'QUEUED' THEN NEW.status IN ('RUNNING', 'CANCELLED', 'FAILED')
    WHEN 'RUNNING' THEN NEW.status IN
      ('QUEUED', 'WAITING_FOR_APPROVAL', 'COMPLETED', 'FAILED', 'CANCELLED', 'TIMED_OUT')
    WHEN 'WAITING_FOR_APPROVAL' THEN NEW.status IN ('QUEUED', 'CANCELLED')
    ELSE false
  END) THEN
    RAISE EXCEPTION 'execution cannot go from % to %', OLD.status, NEW.status
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER agent_execution_transition BEFORE UPDATE ON "agent_execution"
  FOR EACH ROW EXECUTE FUNCTION check_execution_transition();--> statement-breakpoint

-- Finds stuck runs in every workspace. Recovery has to cross tenants, so this runs with its owner's
-- rights. It is the only such opening, and it returns identifiers and nothing else. The caller then
-- works on each run inside that run's own workspace context.
CREATE FUNCTION due_executions(queued_grace interval, max_rows integer)
RETURNS TABLE (execution_id uuid, workspace_id uuid, user_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT e.id, e.workspace_id, e.initiated_by
  FROM public.agent_execution e
  WHERE (e.status = 'QUEUED' AND e.queued_at < now() - queued_grace)
     OR (e.status = 'RUNNING' AND e.lease_expires_at < now())
     OR (e.status = 'WAITING_FOR_APPROVAL' AND EXISTS (
          SELECT 1 FROM public.approval a
          WHERE a.execution_id = e.id AND a.status = 'PENDING' AND a.expires_at < now()))
  ORDER BY e.queued_at
  LIMIT max_rows
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION due_executions(interval, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION due_executions(interval, integer) TO platform_app;
