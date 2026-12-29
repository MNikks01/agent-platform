-- Each agent has a queue of its own, and an agent may have no worker for a while. Its waiting runs
-- must not crowd out the others here. So what is broken comes first, and then the agents take turns.
CREATE OR REPLACE FUNCTION due_executions(queued_grace interval, max_rows integer)
RETURNS TABLE (execution_id uuid, workspace_id uuid, user_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT due.id, due.workspace_id, due.initiated_by
  FROM (
    SELECT e.id, e.workspace_id, e.initiated_by, e.queued_at, e.agent_id,
           e.status = 'QUEUED' AS only_waits
    FROM public.agent_execution e
    WHERE (e.status = 'QUEUED' AND e.queued_at < now() - queued_grace)
       OR (e.status = 'RUNNING' AND e.lease_expires_at < now())
       OR (e.status = 'WAITING_FOR_APPROVAL' AND EXISTS (
            SELECT 1 FROM public.approval a
            WHERE a.execution_id = e.id AND a.status = 'PENDING' AND a.expires_at < now()))
    UNION ALL
    SELECT e.id, e.workspace_id, e.initiated_by, e.queued_at, e.agent_id, false
    FROM public.agent_execution e
    JOIN public.agent_execution p ON p.id = e.parent_execution_id
    WHERE e.parent_execution_id IS NOT NULL AND e.finished_at IS NULL
      AND e.cancel_requested_at IS NULL
      AND (e.handoff_deadline < now() OR p.finished_at IS NOT NULL)
  ) due
  GROUP BY due.id, due.workspace_id, due.initiated_by, due.queued_at, due.agent_id
  ORDER BY bool_and(due.only_waits),
           row_number() OVER (
             PARTITION BY due.agent_id, bool_and(due.only_waits) ORDER BY due.queued_at),
           due.queued_at
  LIMIT max_rows
$$;
