CREATE TABLE IF NOT EXISTS variable_apps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code varchar(64) NOT NULL,
  name varchar(128) NOT NULL,
  description varchar(500) NOT NULL DEFAULT '',
  created_by varchar(64) NOT NULL DEFAULT '',
  updated_by varchar(64) NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS variable_apps_tenant_code_unique
  ON variable_apps (tenant_id, code);
CREATE INDEX IF NOT EXISTS variable_apps_tenant_updated_idx
  ON variable_apps (tenant_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS variables (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  app_id uuid NOT NULL REFERENCES variable_apps(id) ON DELETE CASCADE,
  key varchar(64) NOT NULL,
  encrypted boolean NOT NULL DEFAULT false,
  value text NOT NULL DEFAULT '',
  description varchar(500) NOT NULL DEFAULT '',
  created_by varchar(64) NOT NULL DEFAULT '',
  updated_by varchar(64) NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS variables_app_key_unique
  ON variables (app_id, key);
CREATE INDEX IF NOT EXISTS variables_tenant_app_idx
  ON variables (tenant_id, app_id);
