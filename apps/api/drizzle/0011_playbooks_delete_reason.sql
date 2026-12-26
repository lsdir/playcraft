ALTER TABLE "playbooks" ADD COLUMN IF NOT EXISTS "deleted_at" timestamp with time zone;
ALTER TABLE "playbooks" ADD COLUMN IF NOT EXISTS "deleted_by" varchar(64) NOT NULL DEFAULT '';
ALTER TABLE "playbooks" ADD COLUMN IF NOT EXISTS "delete_reason" text NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS "playbooks_tenant_id_deleted_at_idx" ON "playbooks" ("tenant_id", "deleted_at");
