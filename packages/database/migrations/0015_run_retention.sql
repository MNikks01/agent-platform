ALTER TABLE "workspace" ADD COLUMN "run_retention_days" integer;--> statement-breakpoint
ALTER TABLE "workspace" ADD CONSTRAINT "workspace_retention_covers_a_month" CHECK (run_retention_days >= 31);--> statement-breakpoint

-- Erases finished runs past their workspace's time, together with the runs they asked for. The
-- application cannot delete runs itself, and the time is read here, so no code path can shorten it.
-- Returns how many went in each workspace. Nothing is left once it returns no row.
CREATE FUNCTION purge_expired_runs(max_runs integer) RETURNS TABLE (workspace uuid, runs integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  doomed uuid[];
BEGIN
  -- One worker at a time; the others skip their turn.
  IF NOT pg_try_advisory_xact_lock(hashtextextended('purge_expired_runs', 0)) THEN
    RETURN;
  END IF;
  WITH RECURSIVE expired AS (
    SELECT e.id FROM public.agent_execution e
    JOIN public.workspace w ON w.id = e.workspace_id
    WHERE e.parent_execution_id IS NULL
      AND e.finished_at < now() - make_interval(days => w.run_retention_days)
      -- A run that was asked for can outlast the one that asked.
      AND NOT EXISTS (
        WITH RECURSIVE below AS (
          SELECT c.id, c.finished_at FROM public.agent_execution c WHERE c.parent_execution_id = e.id
          UNION ALL
          SELECT c.id, c.finished_at FROM public.agent_execution c JOIN below ON c.parent_execution_id = below.id
        )
        SELECT 1 FROM below
        WHERE below.finished_at IS NULL
           OR below.finished_at >= now() - make_interval(days => w.run_retention_days)
      )
    ORDER BY e.finished_at LIMIT max_runs
  ), family AS (
    SELECT id FROM expired
    UNION ALL
    SELECT c.id FROM public.agent_execution c JOIN family ON c.parent_execution_id = family.id
  )
  SELECT array_agg(id) INTO doomed FROM family;
  DELETE FROM public.approval WHERE execution_id = ANY (doomed);
  DELETE FROM public.usage_record WHERE execution_id = ANY (doomed);
  DELETE FROM public.tool_execution WHERE execution_id = ANY (doomed);
  DELETE FROM public.execution_event WHERE execution_id = ANY (doomed);
  RETURN QUERY
    WITH gone AS (
      DELETE FROM public.agent_execution WHERE id = ANY (doomed) RETURNING workspace_id
    )
    SELECT workspace_id, count(*)::integer FROM gone GROUP BY workspace_id;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION purge_expired_runs(integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION purge_expired_runs(integer) TO platform_app;
