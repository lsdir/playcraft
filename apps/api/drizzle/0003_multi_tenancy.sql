CREATE TABLE IF NOT EXISTS "tenants" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "code" varchar(64) NOT NULL,
  "name" varchar(128) NOT NULL,
  "status" varchar(16) DEFAULT 'active' NOT NULL,
  "description" text DEFAULT '' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "tenants_code_unique" UNIQUE("code")
);

INSERT INTO "tenants" ("code", "name", "status", "description")
VALUES ('default', '默认租户', 'active', '系统默认租户')
ON CONFLICT ("code") DO NOTHING;

CREATE TABLE IF NOT EXISTS "tenant_members" (
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id") ON DELETE CASCADE,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "tenant_members_pk" PRIMARY KEY("tenant_id", "user_id")
);

CREATE INDEX IF NOT EXISTS "tenant_members_user_id_idx"
  ON "tenant_members" ("user_id");

INSERT INTO "tenant_members" ("tenant_id", "user_id")
SELECT t."id", u."id"
FROM "tenants" t
CROSS JOIN "users" u
WHERE t."code" = 'default'
ON CONFLICT ("tenant_id", "user_id") DO NOTHING;

ALTER TABLE "roles"
  ADD COLUMN IF NOT EXISTS "tenant_id" uuid REFERENCES "tenants"("id") ON DELETE CASCADE;

UPDATE "roles"
SET "tenant_id" = (SELECT "id" FROM "tenants" WHERE "code" = 'default' LIMIT 1)
WHERE "tenant_id" IS NULL;

ALTER TABLE "roles"
  ALTER COLUMN "tenant_id" SET NOT NULL;

ALTER TABLE "roles"
  DROP CONSTRAINT IF EXISTS "roles_code_unique";

CREATE UNIQUE INDEX IF NOT EXISTS "roles_tenant_id_code_unique"
  ON "roles" ("tenant_id", "code");

CREATE INDEX IF NOT EXISTS "roles_tenant_id_idx"
  ON "roles" ("tenant_id");

ALTER TABLE "sessions"
  ADD COLUMN IF NOT EXISTS "tenant_id" uuid REFERENCES "tenants"("id") ON DELETE SET NULL;

UPDATE "sessions"
SET "tenant_id" = (SELECT "id" FROM "tenants" WHERE "code" = 'default' LIMIT 1)
WHERE "tenant_id" IS NULL;

CREATE INDEX IF NOT EXISTS "sessions_tenant_id_idx"
  ON "sessions" ("tenant_id");

ALTER TABLE "operation_logs"
  ADD COLUMN IF NOT EXISTS "tenant_id" uuid REFERENCES "tenants"("id") ON DELETE SET NULL;

UPDATE "operation_logs"
SET "tenant_id" = (SELECT "id" FROM "tenants" WHERE "code" = 'default' LIMIT 1)
WHERE "tenant_id" IS NULL;

CREATE INDEX IF NOT EXISTS "operation_logs_tenant_id_created_at_idx"
  ON "operation_logs" ("tenant_id", "created_at");
