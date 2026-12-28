ALTER TABLE "audit_seal" ADD COLUMN "signature" text;--> statement-breakpoint
ALTER TABLE "audit_seal" ADD COLUMN "archived_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "audit_seal_unsigned_idx" ON "audit_seal" USING btree ("workspace_id","number") WHERE signature is null;--> statement-breakpoint
CREATE INDEX "audit_seal_uncopied_idx" ON "audit_seal" USING btree ("workspace_id","number") WHERE archived_at is null;--> statement-breakpoint

-- What a hash covers, as text, so that a program without this database can compute it again.
CREATE FUNCTION audit_text(e public.audit_log) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_array(
    e.id, e.workspace_id, e.actor_user_id, e.action, e.target_type, e.target_id, e.metadata,
    e.request_id, extract(epoch FROM e.created_at))::text
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION audit_digest(e public.audit_log) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT encode(sha256(convert_to(public.audit_text(e), 'UTF8')), 'hex')
$$;--> statement-breakpoint

-- Names seals that wait for a signature or a copy. Names only: what they cover is read under row-level
-- security. In random order, so that seals which cannot be completed never keep the others waiting.
CREATE FUNCTION open_audit_seals(with_archive boolean, max_seals integer)
RETURNS TABLE (workspace uuid, seal_number integer)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT s.workspace_id, s.number FROM public.audit_seal s
  WHERE s.signature IS NULL OR (with_archive AND s.archived_at IS NULL)
  ORDER BY random() LIMIT max_seals
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION open_audit_seals(boolean, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION open_audit_seals(boolean, integer) TO platform_app;--> statement-breakpoint

-- Each can be set once. The application still cannot change a seal.
CREATE FUNCTION complete_audit_seal(of_workspace uuid, of_number integer, new_signature text, is_archived boolean)
RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  UPDATE public.audit_seal SET
    signature = coalesce(signature, new_signature),
    archived_at = coalesce(archived_at, CASE WHEN is_archived THEN now() END)
  WHERE workspace_id = of_workspace AND number = of_number
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION complete_audit_seal(uuid, integer, text, boolean) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION complete_audit_seal(uuid, integer, text, boolean) TO platform_app;--> statement-breakpoint

GRANT USAGE ON SCHEMA public TO platform_auditor;--> statement-breakpoint
GRANT SELECT ON "audit_log", "audit_seal" TO platform_auditor;--> statement-breakpoint
CREATE POLICY "audit_log_auditor" ON "audit_log" FOR SELECT TO platform_auditor USING (true);--> statement-breakpoint
CREATE POLICY "audit_seal_auditor" ON "audit_seal" FOR SELECT TO platform_auditor USING (true);
