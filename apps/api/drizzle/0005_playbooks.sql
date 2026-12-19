CREATE TABLE IF NOT EXISTS "playbooks" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id") ON DELETE cascade,
  "code" varchar(64) NOT NULL,
  "name" varchar(128) NOT NULL,
  "description" text DEFAULT '' NOT NULL,
  "icon" jsonb,
  "status" varchar(16) DEFAULT 'draft' NOT NULL,
  "draft" jsonb,
  "created_by" varchar(64) DEFAULT '' NOT NULL,
  "updated_by" varchar(64) DEFAULT '' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "playbooks_tenant_id_code_unique" ON "playbooks" ("tenant_id", "code");
CREATE INDEX IF NOT EXISTS "playbooks_tenant_id_status_updated_at_idx" ON "playbooks" ("tenant_id", "status", "updated_at");

CREATE TABLE IF NOT EXISTS "playbook_versions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id") ON DELETE cascade,
  "playbook_id" uuid NOT NULL REFERENCES "playbooks"("id") ON DELETE cascade,
  "version" integer NOT NULL,
  "is_active" boolean DEFAULT false NOT NULL,
  "sop" text DEFAULT '' NOT NULL,
  "schemas" jsonb NOT NULL,
  "test_cases" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "source_code" text DEFAULT '' NOT NULL,
  "generate_model" jsonb,
  "execute_model" jsonb,
  "changelog" text DEFAULT '' NOT NULL,
  "created_by" varchar(64) DEFAULT '' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "playbook_versions_playbook_id_version_unique" ON "playbook_versions" ("playbook_id", "version");
CREATE UNIQUE INDEX IF NOT EXISTS "playbook_versions_playbook_id_active_unique" ON "playbook_versions" ("playbook_id") WHERE "is_active" = true;
CREATE INDEX IF NOT EXISTS "playbook_versions_tenant_id_playbook_id_idx" ON "playbook_versions" ("tenant_id", "playbook_id");

CREATE TABLE IF NOT EXISTS "playbook_invocations" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id") ON DELETE cascade,
  "playbook_id" uuid NOT NULL REFERENCES "playbooks"("id") ON DELETE cascade,
  "version_id" uuid REFERENCES "playbook_versions"("id") ON DELETE set null,
  "source" varchar(16) DEFAULT 'test_run' NOT NULL,
  "status" varchar(16) DEFAULT 'pending' NOT NULL,
  "callback_token_hash" varchar(64),
  "input" jsonb NOT NULL,
  "output" jsonb,
  "logs" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "error_message" text DEFAULT '' NOT NULL,
  "duration_ms" integer,
  "container_id" varchar(128) DEFAULT '' NOT NULL,
  "timeout_at" timestamp with time zone,
  "created_by" varchar(64) DEFAULT '' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "finished_at" timestamp with time zone
);

CREATE INDEX IF NOT EXISTS "playbook_invocations_tenant_playbook_created_idx" ON "playbook_invocations" ("tenant_id", "playbook_id", "created_at");
CREATE INDEX IF NOT EXISTS "playbook_invocations_status_timeout_idx" ON "playbook_invocations" ("status", "timeout_at");

-- Idempotent permission rename: function:* -> playbook:*
INSERT INTO "permissions" ("code", "description") VALUES
  ('playbook:read', '查看当前租户的剧本列表、详情、草稿与发布版本'),
  ('playbook:write', '创建与编辑剧本草稿、使用 AI 生成代码、发布与回滚版本')
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_code")
SELECT "role_id", 'playbook:read' FROM "role_permissions" WHERE "permission_code" = 'function:read'
ON CONFLICT DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_code")
SELECT "role_id", 'playbook:write' FROM "role_permissions" WHERE "permission_code" = 'function:write'
ON CONFLICT DO NOTHING;

DELETE FROM "role_permissions" WHERE "permission_code" IN ('function:read', 'function:write');
DELETE FROM "permissions" WHERE "code" IN ('function:read', 'function:write');
