DROP TABLE IF EXISTS "playbook_ai_messages" CASCADE;
DROP TABLE IF EXISTS "playbook_ai_summaries" CASCADE;

CREATE TABLE "agent_messages" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id") ON DELETE cascade,
  "target_type" varchar(32) NOT NULL,
  "target_id" uuid NOT NULL,
  "scope" varchar(32) NOT NULL,
  "role" varchar(16) NOT NULL,
  "content" text NOT NULL,
  "metadata" jsonb,
  "created_by" varchar(64) NOT NULL DEFAULT '',
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE INDEX "agent_messages_lookup_idx"
  ON "agent_messages" ("tenant_id", "target_type", "target_id", "scope", "created_at");

CREATE TABLE "agent_summaries" (
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id") ON DELETE cascade,
  "target_type" varchar(32) NOT NULL,
  "target_id" uuid NOT NULL,
  "scope" varchar(32) NOT NULL,
  "summary" text NOT NULL,
  "covered_until_id" uuid NOT NULL,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  PRIMARY KEY ("tenant_id", "target_type", "target_id", "scope")
);

ALTER TABLE "playbooks" DROP COLUMN IF EXISTS "draft";
UPDATE "playbooks" SET "active_version_id" = NULL;

ALTER TABLE "playbook_invocations" DROP CONSTRAINT IF EXISTS "playbook_invocations_version_id_playbook_versions_id_fk";
ALTER TABLE "playbooks" DROP CONSTRAINT IF EXISTS "playbooks_active_version_id_playbook_versions_id_fk";
DROP TABLE IF EXISTS "playbook_versions" CASCADE;

CREATE TABLE "playbook_versions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id") ON DELETE cascade,
  "playbook_id" uuid NOT NULL REFERENCES "playbooks"("id") ON DELETE cascade,
  "status" varchar(16) NOT NULL DEFAULT 'draft',
  "version" integer,
  "requirements" text NOT NULL DEFAULT '',
  "design" jsonb NOT NULL,
  "develop" jsonb NOT NULL,
  "test" text NOT NULL DEFAULT '{"cases":[],"report":null}',
  "stages" jsonb NOT NULL,
  "changelog" text NOT NULL DEFAULT '',
  "created_by" varchar(64) NOT NULL DEFAULT '',
  "updated_by" varchar(64) NOT NULL DEFAULT '',
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX "playbook_versions_playbook_id_version_unique"
  ON "playbook_versions" ("playbook_id", "version")
  WHERE "version" IS NOT NULL;
CREATE UNIQUE INDEX "playbook_versions_playbook_id_draft_unique"
  ON "playbook_versions" ("playbook_id")
  WHERE "status" = 'draft';
CREATE INDEX "playbook_versions_tenant_id_playbook_id_idx"
  ON "playbook_versions" ("tenant_id", "playbook_id");
CREATE INDEX "playbook_versions_playbook_id_status_idx"
  ON "playbook_versions" ("playbook_id", "status");

ALTER TABLE "playbooks"
  ADD CONSTRAINT "playbooks_active_version_id_playbook_versions_id_fk"
  FOREIGN KEY ("active_version_id") REFERENCES "playbook_versions"("id") ON DELETE set null;

ALTER TABLE "playbook_invocations"
  ADD CONSTRAINT "playbook_invocations_version_id_playbook_versions_id_fk"
  FOREIGN KEY ("version_id") REFERENCES "playbook_versions"("id") ON DELETE set null;
