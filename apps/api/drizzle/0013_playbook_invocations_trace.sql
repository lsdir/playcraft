ALTER TABLE "playbook_invocations"
  ADD COLUMN IF NOT EXISTS "trace_id" varchar(64),
  ADD COLUMN IF NOT EXISTS "parent_execution_id" uuid;

UPDATE "playbook_invocations"
  SET "trace_id" = "id"::text
  WHERE "trace_id" IS NULL;

ALTER TABLE "playbook_invocations"
  ALTER COLUMN "status" SET DEFAULT 'running',
  ALTER COLUMN "trace_id" SET NOT NULL;

CREATE INDEX IF NOT EXISTS "playbook_invocations_tenant_trace_idx"
  ON "playbook_invocations" ("tenant_id", "trace_id", "created_at");
