CREATE TABLE IF NOT EXISTS "app_credentials" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id") ON DELETE CASCADE,
  "name" varchar(128) NOT NULL,
  "description" text DEFAULT '' NOT NULL,
  "key_hash" varchar(64) NOT NULL,
  "rps_limit" integer,
  "status" varchar(16) DEFAULT 'active' NOT NULL,
  "expires_at" timestamp with time zone,
  "created_by" varchar(64) DEFAULT '' NOT NULL,
  "updated_by" varchar(64) DEFAULT '' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "app_credentials_tenant_id_name_unique"
  ON "app_credentials" ("tenant_id", "name");

CREATE UNIQUE INDEX IF NOT EXISTS "app_credentials_key_hash_unique"
  ON "app_credentials" ("key_hash");

CREATE INDEX IF NOT EXISTS "app_credentials_tenant_id_updated_at_idx"
  ON "app_credentials" ("tenant_id", "updated_at");

CREATE TABLE IF NOT EXISTS "app_credential_playbooks" (
  "credential_id" uuid NOT NULL REFERENCES "app_credentials"("id") ON DELETE CASCADE,
  "playbook_id" uuid NOT NULL REFERENCES "playbooks"("id") ON DELETE CASCADE,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  PRIMARY KEY ("credential_id", "playbook_id")
);

CREATE INDEX IF NOT EXISTS "app_credential_playbooks_playbook_id_idx"
  ON "app_credential_playbooks" ("playbook_id");

CREATE TABLE IF NOT EXISTS "app_credential_logs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id") ON DELETE CASCADE,
  "credential_id" uuid REFERENCES "app_credentials"("id") ON DELETE SET NULL,
  "credential_name" varchar(128) DEFAULT '' NOT NULL,
  "method" varchar(16) NOT NULL,
  "path" varchar(512) NOT NULL,
  "playbook_code" varchar(64) DEFAULT '' NOT NULL,
  "status_code" integer NOT NULL,
  "outcome" varchar(16) NOT NULL,
  "error_code" varchar(64) DEFAULT '' NOT NULL,
  "trace_id" varchar(64) DEFAULT '' NOT NULL,
  "ip" varchar(64) DEFAULT '' NOT NULL,
  "duration_ms" integer DEFAULT 0 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "app_credential_logs_tenant_cred_created_idx"
  ON "app_credential_logs" ("tenant_id", "credential_id", "created_at");

CREATE INDEX IF NOT EXISTS "app_credential_logs_tenant_created_idx"
  ON "app_credential_logs" ("tenant_id", "created_at");

CREATE INDEX IF NOT EXISTS "app_credential_logs_created_at_idx"
  ON "app_credential_logs" ("created_at");
