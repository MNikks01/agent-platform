CREATE TYPE "public"."integration_kind" AS ENUM('prometheus', 'loki');--> statement-breakpoint
CREATE TABLE "integration" (
	"workspace_id" uuid NOT NULL,
	"kind" "integration_kind" NOT NULL,
	"url" text NOT NULL,
	"credential_type" text NOT NULL,
	"sealed_credential" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "integration_workspace_id_kind_pk" PRIMARY KEY("workspace_id","kind")
);
--> statement-breakpoint
ALTER TABLE "integration" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "integration" ADD CONSTRAINT "integration_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "integration_all" ON "integration" AS PERMISSIVE FOR ALL TO "platform_app" USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "integration" TO platform_app;
