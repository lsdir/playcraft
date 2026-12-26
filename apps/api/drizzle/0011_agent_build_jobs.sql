CREATE TABLE IF NOT EXISTS "agent_build_jobs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id") ON DELETE cascade,
  "target_type" varchar(16) NOT NULL,
  "target_id" uuid NOT NULL,
  "status" varchar(16) DEFAULT 'queued' NOT NULL,
  "stages" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "clarifications" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "model" jsonb,
  "error_message" text,
  "created_by" varchar(64) DEFAULT '' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "finished_at" timestamp with time zone
);

CREATE INDEX IF NOT EXISTS "agent_build_jobs_tenant_target_created_idx"
  ON "agent_build_jobs" ("tenant_id", "target_type", "target_id", "created_at");

CREATE INDEX IF NOT EXISTS "agent_build_jobs_tenant_status_idx"
  ON "agent_build_jobs" ("tenant_id", "status");
