ALTER TABLE "playbook_invocations"
  ADD COLUMN IF NOT EXISTS "started_at" timestamp with time zone;

ALTER TABLE "playbook_invocations"
  ALTER COLUMN "status" SET DEFAULT 'created';

CREATE INDEX IF NOT EXISTS "playbook_invocations_tenant_status_idx"
  ON "playbook_invocations" ("tenant_id", "status", "created_at");
