ALTER TABLE "playbooks"
  ALTER COLUMN "draft" TYPE text USING "draft"::text;

ALTER TABLE "playbook_versions"
  ALTER COLUMN "test_cases" TYPE text USING "test_cases"::text;

ALTER TABLE "playbook_versions"
  ALTER COLUMN "test_cases" SET DEFAULT '[]';
