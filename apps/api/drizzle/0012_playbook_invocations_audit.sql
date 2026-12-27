ALTER TABLE "playbook_invocations"
  DROP COLUMN IF EXISTS "callback_token_hash",
  DROP COLUMN IF EXISTS "container_id",
  DROP COLUMN IF EXISTS "timeout_at",
  ALTER COLUMN "status" SET DEFAULT 'running',
  ALTER COLUMN "input" DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS "error_code" varchar(32),
  ADD COLUMN IF NOT EXISTS "executor" jsonb;

DROP INDEX IF EXISTS "playbook_invocations_status_timeout_idx";

CREATE INDEX IF NOT EXISTS "playbook_invocations_tenant_created_idx"
  ON "playbook_invocations" ("tenant_id", "created_at");
