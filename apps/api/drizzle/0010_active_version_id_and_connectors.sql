-- 1. Move active version pointer from playbook_versions.is_active to playbooks.active_version_id
ALTER TABLE "playbooks"
  ADD COLUMN "active_version_id" uuid REFERENCES "playbook_versions"("id") ON DELETE set null;

UPDATE "playbooks" p
SET "active_version_id" = pv."id"
FROM "playbook_versions" pv
WHERE pv."playbook_id" = p."id"
  AND pv."is_active" = true;

ALTER TABLE "playbook_versions"
  DROP COLUMN "is_active";

-- 2. Connectors tables (active version lives on connectors.active_version_id)
CREATE TABLE "connectors" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id") ON DELETE cascade,
  "code" varchar(64) NOT NULL,
  "name" varchar(128) NOT NULL,
  "description" text DEFAULT '' NOT NULL,
  "icon" jsonb,
  "type" varchar(32) NOT NULL,
  "status" varchar(16) DEFAULT 'draft' NOT NULL,
  "active_version_id" uuid,
  "draft" text,
  "created_by" varchar(64) DEFAULT '' NOT NULL,
  "updated_by" varchar(64) DEFAULT '' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX "connectors_tenant_id_code_unique"
  ON "connectors" ("tenant_id", "code");
CREATE INDEX "connectors_tenant_id_type_status_updated_at_idx"
  ON "connectors" ("tenant_id", "type", "status", "updated_at");

CREATE TABLE "connector_versions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id") ON DELETE cascade,
  "connector_id" uuid NOT NULL REFERENCES "connectors"("id") ON DELETE cascade,
  "version" integer NOT NULL,
  "config" jsonb NOT NULL,
  "schemas" jsonb NOT NULL,
  "changelog" text DEFAULT '' NOT NULL,
  "created_by" varchar(64) DEFAULT '' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX "connector_versions_connector_id_version_unique"
  ON "connector_versions" ("connector_id", "version");
CREATE INDEX "connector_versions_tenant_id_connector_id_idx"
  ON "connector_versions" ("tenant_id", "connector_id");

ALTER TABLE "connectors"
  ADD CONSTRAINT "connectors_active_version_id_connector_versions_id_fk"
  FOREIGN KEY ("active_version_id") REFERENCES "connector_versions"("id") ON DELETE set null;

CREATE TABLE "connector_grants" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id") ON DELETE cascade,
  "connector_id" uuid NOT NULL REFERENCES "connectors"("id") ON DELETE cascade,
  "subject_type" varchar(16) NOT NULL,
  "subject_id" uuid NOT NULL,
  "created_by" varchar(64) DEFAULT '' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX "connector_grants_unique"
  ON "connector_grants" ("connector_id", "subject_type", "subject_id");
CREATE INDEX "connector_grants_tenant_subject_idx"
  ON "connector_grants" ("tenant_id", "subject_type", "subject_id");

CREATE TABLE "playbook_version_connectors" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id") ON DELETE cascade,
  "playbook_version_id" uuid NOT NULL REFERENCES "playbook_versions"("id") ON DELETE cascade,
  "connector_version_id" uuid NOT NULL REFERENCES "connector_versions"("id") ON DELETE restrict,
  "alias" varchar(64) NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX "playbook_version_connectors_version_alias_unique"
  ON "playbook_version_connectors" ("playbook_version_id", "alias");
CREATE INDEX "playbook_version_connectors_connector_version_idx"
  ON "playbook_version_connectors" ("connector_version_id");
