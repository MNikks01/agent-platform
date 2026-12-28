ALTER TYPE "public"."execution_status" ADD VALUE 'WAITING_FOR_AGENT' BEFORE 'COMPLETED';--> statement-breakpoint
ALTER TABLE "agent_execution" ADD COLUMN "parent_execution_id" uuid;--> statement-breakpoint
ALTER TABLE "agent_execution" ADD COLUMN "handoff_call_id" uuid;--> statement-breakpoint
ALTER TABLE "agent_execution" ADD COLUMN "handoff_deadline" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "agent_execution" ADD COLUMN "max_tokens" integer;--> statement-breakpoint
ALTER TABLE "agent_execution" ADD COLUMN "max_cost_usd" double precision;--> statement-breakpoint
ALTER TABLE "agent_execution" ADD COLUMN "max_mode" "agent_mode";--> statement-breakpoint
ALTER TABLE "agent_execution" ADD CONSTRAINT "agent_execution_parent_execution_id_agent_execution_id_fk" FOREIGN KEY ("parent_execution_id") REFERENCES "public"."agent_execution"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agent_execution_parent_idx" ON "agent_execution" USING btree ("parent_execution_id") WHERE parent_execution_id is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "agent_execution_open_child_uq" ON "agent_execution" USING btree ("parent_execution_id") WHERE parent_execution_id is not null and finished_at is null;--> statement-breakpoint
ALTER TABLE "agent_execution" ADD CONSTRAINT "agent_execution_handoff_call_id_unique" UNIQUE("handoff_call_id");--> statement-breakpoint

-- From here on written by hand. A new enum value cannot be used in the transaction that adds it. The
-- bodies below may name it all the same, because they are only looked at when they are called.
CREATE OR REPLACE FUNCTION check_execution_transition() RETURNS trigger LANGUAGE plpgsql AS $$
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
      ('QUEUED', 'WAITING_FOR_APPROVAL', 'WAITING_FOR_AGENT', 'COMPLETED', 'FAILED', 'CANCELLED',
       'TIMED_OUT')
    WHEN 'WAITING_FOR_APPROVAL' THEN NEW.status IN ('QUEUED', 'CANCELLED')
    WHEN 'WAITING_FOR_AGENT' THEN NEW.status IN ('QUEUED', 'CANCELLED')
    ELSE false
  END) THEN
    RAISE EXCEPTION 'execution cannot go from % to %', OLD.status, NEW.status
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint

-- Also finds runs made for another run that has finished, or that took longer than that one waits.
-- In two halves, so that each can use its own partial index.
CREATE OR REPLACE FUNCTION due_executions(queued_grace interval, max_rows integer)
RETURNS TABLE (execution_id uuid, workspace_id uuid, user_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT due.id, due.workspace_id, due.initiated_by
  FROM (
    SELECT e.id, e.workspace_id, e.initiated_by, e.queued_at
    FROM public.agent_execution e
    WHERE (e.status = 'QUEUED' AND e.queued_at < now() - queued_grace)
       OR (e.status = 'RUNNING' AND e.lease_expires_at < now())
       OR (e.status = 'WAITING_FOR_APPROVAL' AND EXISTS (
            SELECT 1 FROM public.approval a
            WHERE a.execution_id = e.id AND a.status = 'PENDING' AND a.expires_at < now()))
    UNION
    SELECT e.id, e.workspace_id, e.initiated_by, e.queued_at
    FROM public.agent_execution e
    JOIN public.agent_execution p ON p.id = e.parent_execution_id
    WHERE e.parent_execution_id IS NOT NULL AND e.finished_at IS NULL
      AND e.cancel_requested_at IS NULL
      AND (e.handoff_deadline < now() OR p.finished_at IS NOT NULL)
  ) due
  ORDER BY due.queued_at
  LIMIT max_rows
$$;--> statement-breakpoint

-- As before, but every unfinished run counts as active.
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
    SELECT 1 FROM public.agent_execution WHERE workspace_id = doomed AND finished_at IS NULL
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
