CREATE TABLE IF NOT EXISTS "playbook_ai_summaries" (
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id") ON DELETE CASCADE,
  "playbook_id" uuid NOT NULL REFERENCES "playbooks"("id") ON DELETE CASCADE,
  "scope" varchar(16) NOT NULL,
  "summary" text NOT NULL,
  "covered_until_id" uuid NOT NULL,
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("tenant_id", "playbook_id", "scope")
);
