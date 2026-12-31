-- How many runs are not over, for the metrics of the worker. It counts over all workspaces and tells
-- nothing about any of them.
CREATE FUNCTION count_open_executions()
RETURNS TABLE (status text, total bigint, oldest_seconds double precision)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT e.status::text, count(*), extract(epoch FROM now() - min(e.queued_at))::double precision
  FROM public.agent_execution e
  WHERE e.finished_at IS NULL
  GROUP BY e.status
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION count_open_executions() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION count_open_executions() TO platform_app;
