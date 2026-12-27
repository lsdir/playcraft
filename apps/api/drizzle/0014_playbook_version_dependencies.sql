ALTER TABLE "playbook_versions"
  ADD COLUMN IF NOT EXISTS "dependencies" jsonb NOT NULL DEFAULT '{"connectors":[],"playbooks":[]}'::jsonb;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.tables
    WHERE table_schema = 'public'
      AND table_name = 'playbook_version_connectors'
  ) THEN
    UPDATE "playbook_versions" pv
    SET "dependencies" = jsonb_set(
      pv."dependencies",
      '{connectors}',
      COALESCE(sub."connectors", '[]'::jsonb)
    )
    FROM (
      SELECT
        pvc."playbook_version_id",
        jsonb_agg(
          jsonb_build_object(
            'alias', pvc."alias",
            'connectorId', cv."connector_id",
            'connectorVersionId', pvc."connector_version_id"
          )
          ORDER BY pvc."alias"
        ) AS "connectors"
      FROM "playbook_version_connectors" pvc
      JOIN "connector_versions" cv ON cv."id" = pvc."connector_version_id"
      GROUP BY pvc."playbook_version_id"
    ) sub
    WHERE pv."id" = sub."playbook_version_id";
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "playbook_versions_dependencies_gin_idx"
  ON "playbook_versions" USING gin ("dependencies" jsonb_path_ops);

DROP TABLE IF EXISTS "playbook_version_connectors";
