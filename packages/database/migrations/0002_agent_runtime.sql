CREATE TYPE "public"."approval_status" AS ENUM('PENDING', 'APPROVED', 'REJECTED', 'EXPIRED', 'CANCELLED');--> statement-breakpoint
CREATE TYPE "public"."execution_event_type" AS ENUM('execution.queued', 'execution.started', 'execution.waiting', 'execution.recovered', 'execution.cancel_requested', 'execution.completed', 'execution.failed', 'execution.cancelled', 'execution.timed_out', 'step.completed', 'tool.started', 'tool.succeeded', 'tool.failed', 'tool.denied', 'tool.outcome_unknown', 'approval.requested', 'approval.decided', 'model.responded');--> statement-breakpoint
CREATE TYPE "public"."execution_status" AS ENUM('QUEUED', 'RUNNING', 'WAITING_FOR_APPROVAL', 'COMPLETED', 'FAILED', 'CANCELLED', 'TIMED_OUT');--> statement-breakpoint
CREATE TYPE "public"."risk_level" AS ENUM('low', 'medium', 'high', 'critical');--> statement-breakpoint
CREATE TYPE "public"."tool_status" AS ENUM('PENDING_APPROVAL', 'STARTED', 'SUCCEEDED', 'FAILED', 'DENIED', 'UNKNOWN');--> statement-breakpoint
CREATE TABLE "agent_execution" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"initiated_by" uuid NOT NULL,
	"agent_id" text NOT NULL,
	"agent_version" text NOT NULL,
	"status" "execution_status" DEFAULT 'QUEUED' NOT NULL,
	"input" jsonb NOT NULL,
	"current_step" text NOT NULL,
	"state" jsonb NOT NULL,
	"output" jsonb,
	"error" jsonb,
	"steps_used" integer DEFAULT 0 NOT NULL,
	"tool_calls_used" integer DEFAULT 0 NOT NULL,
	"tokens_used" integer DEFAULT 0 NOT NULL,
	"active_ms" integer DEFAULT 0 NOT NULL,
	"last_sequence" integer DEFAULT 0 NOT NULL,
	"queue_generation" integer DEFAULT 1 NOT NULL,
	"crash_count" integer DEFAULT 0 NOT NULL,
	"lease_owner" uuid,
	"lease_expires_at" timestamp with time zone,
	"cancel_requested_at" timestamp with time zone,
	"idempotency_key" text,
	"request_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"queued_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "agent_execution" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "approval" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"execution_id" uuid NOT NULL,
	"tool_execution_id" uuid NOT NULL,
	"tool" text NOT NULL,
	"required_permission" text NOT NULL,
	"risk" "risk_level" NOT NULL,
	"target" text NOT NULL,
	"parameters" jsonb NOT NULL,
	"operation_hash" text NOT NULL,
	"agent_reason" text NOT NULL,
	"expected_impact" text NOT NULL,
	"status" "approval_status" DEFAULT 'PENDING' NOT NULL,
	"requested_by" uuid NOT NULL,
	"decided_by" uuid,
	"comment" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"decided_at" timestamp with time zone,
	"consumed_at" timestamp with time zone,
	CONSTRAINT "approval_tool_execution_id_unique" UNIQUE("tool_execution_id")
);
--> statement-breakpoint
ALTER TABLE "approval" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "email_outbox" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"recipient" text NOT NULL,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_error" text,
	"failed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "execution_event" (
	"execution_id" uuid NOT NULL,
	"sequence" integer NOT NULL,
	"workspace_id" uuid NOT NULL,
	"type" "execution_event_type" NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "execution_event_execution_id_sequence_pk" PRIMARY KEY("execution_id","sequence")
);
--> statement-breakpoint
ALTER TABLE "execution_event" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "tool_execution" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"execution_id" uuid NOT NULL,
	"call_key" text NOT NULL,
	"tool" text NOT NULL,
	"tool_version" text NOT NULL,
	"target" text NOT NULL,
	"status" "tool_status" NOT NULL,
	"operation_hash" text NOT NULL,
	"input" jsonb NOT NULL,
	"output" jsonb,
	"error" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "tool_execution" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "usage_record" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"execution_id" uuid NOT NULL,
	"model" text NOT NULL,
	"input_tokens" integer NOT NULL,
	"output_tokens" integer NOT NULL,
	"cost_micro_usd" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "usage_record" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "workspace" ADD COLUMN "allow_self_approval" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_execution" ADD CONSTRAINT "agent_execution_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_execution" ADD CONSTRAINT "agent_execution_initiated_by_user_id_fk" FOREIGN KEY ("initiated_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval" ADD CONSTRAINT "approval_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval" ADD CONSTRAINT "approval_execution_id_agent_execution_id_fk" FOREIGN KEY ("execution_id") REFERENCES "public"."agent_execution"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval" ADD CONSTRAINT "approval_tool_execution_id_tool_execution_id_fk" FOREIGN KEY ("tool_execution_id") REFERENCES "public"."tool_execution"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval" ADD CONSTRAINT "approval_requested_by_user_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval" ADD CONSTRAINT "approval_decided_by_user_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "execution_event" ADD CONSTRAINT "execution_event_execution_id_agent_execution_id_fk" FOREIGN KEY ("execution_id") REFERENCES "public"."agent_execution"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "execution_event" ADD CONSTRAINT "execution_event_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tool_execution" ADD CONSTRAINT "tool_execution_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tool_execution" ADD CONSTRAINT "tool_execution_execution_id_agent_execution_id_fk" FOREIGN KEY ("execution_id") REFERENCES "public"."agent_execution"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "usage_record" ADD CONSTRAINT "usage_record_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "usage_record" ADD CONSTRAINT "usage_record_execution_id_agent_execution_id_fk" FOREIGN KEY ("execution_id") REFERENCES "public"."agent_execution"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agent_execution_workspace_idx" ON "agent_execution" USING btree ("workspace_id","id");--> statement-breakpoint
CREATE INDEX "agent_execution_active_idx" ON "agent_execution" USING btree ("status") WHERE status in ('QUEUED', 'RUNNING', 'WAITING_FOR_APPROVAL');--> statement-breakpoint
CREATE UNIQUE INDEX "agent_execution_idempotency_uq" ON "agent_execution" USING btree ("workspace_id","initiated_by","idempotency_key");--> statement-breakpoint
CREATE INDEX "approval_workspace_idx" ON "approval" USING btree ("workspace_id","id");--> statement-breakpoint
CREATE INDEX "approval_execution_idx" ON "approval" USING btree ("execution_id");--> statement-breakpoint
CREATE INDEX "email_outbox_due_idx" ON "email_outbox" USING btree ("next_attempt_at") WHERE failed_at is null;--> statement-breakpoint
CREATE UNIQUE INDEX "tool_execution_call_uq" ON "tool_execution" USING btree ("execution_id","call_key");--> statement-breakpoint
CREATE INDEX "tool_execution_rate_idx" ON "tool_execution" USING btree ("workspace_id","tool","started_at");--> statement-breakpoint
CREATE INDEX "usage_record_workspace_idx" ON "usage_record" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE INDEX "usage_record_execution_idx" ON "usage_record" USING btree ("execution_id");--> statement-breakpoint
CREATE POLICY "execution_all" ON "agent_execution" AS PERMISSIVE FOR ALL TO "platform_app" USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "approval_all" ON "approval" AS PERMISSIVE FOR ALL TO "platform_app" USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "event_select" ON "execution_event" AS PERMISSIVE FOR SELECT TO "platform_app" USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "event_insert" ON "execution_event" AS PERMISSIVE FOR INSERT TO "platform_app" WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tool_execution_all" ON "tool_execution" AS PERMISSIVE FOR ALL TO "platform_app" USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "usage_select" ON "usage_record" AS PERMISSIVE FOR SELECT TO "platform_app" USING (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "usage_insert" ON "usage_record" AS PERMISSIVE FOR INSERT TO "platform_app" WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);