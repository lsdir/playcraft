CREATE TABLE IF NOT EXISTS "playbook_ai_messages" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id") ON DELETE cascade,
  "playbook_id" uuid NOT NULL REFERENCES "playbooks"("id") ON DELETE cascade,
  "scope" varchar(16) NOT NULL,
  "role" varchar(16) NOT NULL,
  "content" text NOT NULL,
  "created_by" varchar(64) DEFAULT '' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "playbook_ai_messages_lookup_idx" ON "playbook_ai_messages" ("tenant_id", "playbook_id", "scope", "created_at");
