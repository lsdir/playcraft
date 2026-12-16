CREATE TABLE IF NOT EXISTS "model_providers" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id") ON DELETE CASCADE,
  "name" varchar(128) NOT NULL,
  "protocol" varchar(32) NOT NULL,
  "base_url" varchar(512) NOT NULL,
  "api_key_encrypted" text DEFAULT '' NOT NULL,
  "api_key_masked" varchar(64) DEFAULT '' NOT NULL,
  "models" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "enabled" boolean DEFAULT true NOT NULL,
  "description" text DEFAULT '' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "model_providers_tenant_id_name_unique"
  ON "model_providers" ("tenant_id", "name");

CREATE INDEX IF NOT EXISTS "model_providers_tenant_id_idx"
  ON "model_providers" ("tenant_id");
