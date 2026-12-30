ALTER TABLE "playbook_invocations"
  ADD COLUMN IF NOT EXISTS "credential_id" uuid REFERENCES "app_credentials"("id") ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS "playbook_invocations_tenant_credential_idx"
  ON "playbook_invocations" ("tenant_id", "credential_id", "created_at");

CREATE TABLE IF NOT EXISTS "oauth_tokens" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "client_id" varchar(64) NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id") ON DELETE CASCADE,
  "permissions" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "access_token_hash" varchar(64) NOT NULL,
  "refresh_token_hash" varchar(64) NOT NULL,
  "access_expires_at" timestamp with time zone NOT NULL,
  "refresh_expires_at" timestamp with time zone NOT NULL,
  "device_label" varchar(128) DEFAULT '' NOT NULL,
  "last_used_at" timestamp with time zone,
  "revoked_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "oauth_tokens_access_token_hash_unique"
  ON "oauth_tokens" ("access_token_hash");

CREATE UNIQUE INDEX IF NOT EXISTS "oauth_tokens_refresh_token_hash_unique"
  ON "oauth_tokens" ("refresh_token_hash");

CREATE INDEX IF NOT EXISTS "oauth_tokens_user_revoked_idx"
  ON "oauth_tokens" ("user_id", "revoked_at");

CREATE INDEX IF NOT EXISTS "oauth_tokens_refresh_expires_idx"
  ON "oauth_tokens" ("refresh_expires_at");
