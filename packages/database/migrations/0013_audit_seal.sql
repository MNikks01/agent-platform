CREATE TABLE "audit_seal" (
	"workspace_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"entries" integer NOT NULL,
	"hash" text NOT NULL,
	"sealed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "audit_seal_workspace_id_number_pk" PRIMARY KEY("workspace_id","number")
);
--> statement-breakpoint
ALTER TABLE "audit_seal" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "audit_log" ADD COLUMN "seal" integer;--> statement-breakpoint
ALTER TABLE "audit_seal" ADD CONSTRAINT "audit_seal_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_workspace_id_seal_audit_seal_workspace_id_number_fk" FOREIGN KEY ("workspace_id","seal") REFERENCES "public"."audit_seal"("workspace_id","number") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_log_unsealed_idx" ON "audit_log" USING btree ("workspace_id","id") WHERE seal is null;--> statement-breakpoint
CREATE POLICY "audit_seal_select" ON "audit_seal" AS PERMISSIVE FOR SELECT TO "platform_app" USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint

GRANT SELECT ON "audit_seal" TO platform_app;--> statement-breakpoint

-- Everything an entry says, except which seal covers it.
CREATE FUNCTION audit_digest(e public.audit_log) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT encode(sha256(convert_to(jsonb_build_array(
    e.id, e.workspace_id, e.actor_user_id, e.action, e.target_type, e.target_id, e.metadata,
    e.request_id, extract(epoch FROM e.created_at))::text, 'UTF8')), 'hex')
$$;--> statement-breakpoint

CREATE FUNCTION audit_seal_hash(previous text, number integer, digests text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT encode(sha256(convert_to(concat_ws(':', previous, number, digests), 'UTF8')), 'hex')
$$;--> statement-breakpoint

-- Seals what is new, by what is there and not by time: an entry can be committed after a younger one.
-- One worker at a time; the others skip their turn.
CREATE FUNCTION seal_audit_log(max_entries integer)
RETURNS TABLE (workspace uuid, seal_number integer, seal_hash text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  previous public.audit_seal;
  ids uuid[];
  digests text;
BEGIN
  IF NOT pg_try_advisory_xact_lock(hashtextextended('seal_audit_log', 0)) THEN
    RETURN;
  END IF;
  FOR workspace IN
    SELECT DISTINCT l.workspace_id FROM public.audit_log l WHERE l.seal IS NULL LIMIT 100
  LOOP
    SELECT array_agg(n.id), string_agg(audit_digest(n), '' ORDER BY n.id) INTO ids, digests
    FROM (SELECT * FROM public.audit_log l
          WHERE l.workspace_id = workspace AND l.seal IS NULL
          ORDER BY l.id LIMIT max_entries) n;
    CONTINUE WHEN ids IS NULL;
    SELECT * INTO previous FROM public.audit_seal s
    WHERE s.workspace_id = workspace ORDER BY s.number DESC LIMIT 1;
    seal_number := coalesce(previous.number, 0) + 1;
    seal_hash := audit_seal_hash(coalesce(previous.hash, ''), seal_number, digests);
    INSERT INTO public.audit_seal (workspace_id, number, entries, hash)
    VALUES (workspace, seal_number, cardinality(ids), seal_hash);
    UPDATE public.audit_log l SET seal = seal_number WHERE l.id = ANY (ids);
    RETURN NEXT;
  END LOOP;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION seal_audit_log(integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION seal_audit_log(integer) TO platform_app;--> statement-breakpoint

-- The first seal that no longer fits its entries, its number or the seal before it. Null if all do.
-- Runs with the caller's rights, so it sees one workspace.
CREATE FUNCTION first_broken_seal() RETURNS integer
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  WITH entries AS (
    SELECT l.seal, string_agg(audit_digest(l), '' ORDER BY l.id) AS digests
    FROM public.audit_log l WHERE l.seal IS NOT NULL GROUP BY l.seal
  ), seals AS (
    SELECT s.number, s.hash,
           coalesce(lag(s.hash) OVER (ORDER BY s.number), '') AS previous,
           row_number() OVER (ORDER BY s.number) AS place
    FROM public.audit_seal s
  )
  SELECT min(s.number) FROM seals s LEFT JOIN entries e ON e.seal = s.number
  WHERE s.number <> s.place
     OR s.hash IS DISTINCT FROM audit_seal_hash(s.previous, s.number, coalesce(e.digests, ''))
$$;
