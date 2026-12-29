ALTER TABLE "usage_record" ADD COLUMN "is_estimate" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE POLICY "usage_settle" ON "usage_record" AS PERMISSIVE FOR UPDATE TO "platform_app" USING (is_estimate and workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid) WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
GRANT UPDATE (input_tokens, output_tokens, cost_micro_usd, duration_ms, error, is_estimate) ON "usage_record" TO platform_app;
