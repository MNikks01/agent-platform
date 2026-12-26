-- Grants are explicit per table: a new table is unreachable until a migration grants it.
GRANT USAGE ON SCHEMA public TO platform_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "user", "session", "account", "verification" TO platform_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "workspace", "workspace_invitation" TO platform_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "workspace_member" TO platform_app;--> statement-breakpoint
-- Append-only: the application can neither rewrite nor erase audit history.
GRANT SELECT, INSERT ON "audit_log" TO platform_app;
