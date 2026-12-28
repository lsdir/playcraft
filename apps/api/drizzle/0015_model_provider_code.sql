ALTER TABLE "model_providers"
  ADD COLUMN IF NOT EXISTS "code" varchar(64);

DO $$
DECLARE
  rec record;
  base_code text;
  candidate text;
  suffix integer;
BEGIN
  FOR rec IN
    SELECT id, tenant_id, name
    FROM "model_providers"
    WHERE "code" IS NULL OR btrim("code") = ''
    ORDER BY created_at ASC, id ASC
  LOOP
    base_code := lower(regexp_replace(rec.name, '[^a-zA-Z0-9-]+', '-', 'g'));
    base_code := regexp_replace(base_code, '-{2,}', '-', 'g');
    base_code := trim(both '-' from base_code);
    IF length(base_code) < 2 OR base_code !~ '^[a-z0-9]' THEN
      base_code := 'provider-' || substring(replace(rec.id::text, '-', '') from 1 for 8);
    END IF;
    base_code := left(base_code, 56);
    candidate := base_code;
    suffix := 2;
    WHILE EXISTS (
      SELECT 1
      FROM "model_providers" mp
      WHERE mp.tenant_id = rec.tenant_id
        AND mp.code = candidate
        AND mp.id <> rec.id
    ) LOOP
      candidate := left(base_code, 64 - length(suffix::text) - 1) || '-' || suffix::text;
      suffix := suffix + 1;
    END LOOP;
    UPDATE "model_providers" SET "code" = candidate WHERE id = rec.id;
  END LOOP;
END $$;

ALTER TABLE "model_providers"
  ALTER COLUMN "code" SET NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS "model_providers_tenant_id_code_unique"
  ON "model_providers" ("tenant_id", "code");

ALTER TABLE "playbook_versions"
  DROP COLUMN IF EXISTS "execute_model";

ALTER TABLE "playbook_versions"
  ALTER COLUMN "dependencies" SET DEFAULT '{"connectors": [], "playbooks": [], "models": []}'::jsonb;
