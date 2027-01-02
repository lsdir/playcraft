CREATE TABLE IF NOT EXISTS "playbook_schedules" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id") ON DELETE cascade,
  "playbook_id" uuid NOT NULL REFERENCES "playbooks"("id") ON DELETE cascade,
  "name" varchar(128) NOT NULL,
  "description" varchar(500) DEFAULT '' NOT NULL,
  "schedule_type" varchar(16) NOT NULL,
  "schedule_config" jsonb NOT NULL,
  "input" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "enabled" boolean DEFAULT true NOT NULL,
  "last_run_at" timestamp with time zone,
  "last_execution_id" uuid,
  "last_status" varchar(16) DEFAULT '' NOT NULL,
  "created_by" varchar(64) DEFAULT '' NOT NULL,
  "updated_by" varchar(64) DEFAULT '' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "playbook_schedules_tenant_updated_idx"
  ON "playbook_schedules" ("tenant_id", "updated_at");

CREATE INDEX IF NOT EXISTS "playbook_schedules_tenant_playbook_idx"
  ON "playbook_schedules" ("tenant_id", "playbook_id");

CREATE INDEX IF NOT EXISTS "playbook_schedules_enabled_idx"
  ON "playbook_schedules" ("enabled");

ALTER TABLE "playbook_invocations"
  ADD COLUMN IF NOT EXISTS "trigger_type" varchar(32),
  ADD COLUMN IF NOT EXISTS "trigger_id" uuid;

UPDATE "playbook_invocations"
SET "trigger_type" = 'app_credential',
    "trigger_id" = "credential_id"
WHERE "credential_id" IS NOT NULL
  AND "trigger_type" IS NULL;

CREATE INDEX IF NOT EXISTS "playbook_invocations_tenant_trigger_created_idx"
  ON "playbook_invocations" ("tenant_id", "trigger_type", "trigger_id", "created_at");
