export const E2E_API_PORT = Number(process.env.E2E_API_PORT ?? 3100);
export const E2E_RUNTIME_PORT = Number(process.env.E2E_RUNTIME_PORT ?? 4200);
export const E2E_WEB_PORT = Number(process.env.E2E_WEB_PORT ?? 5273);
export const E2E_MOCK_LLM_PORT = Number(process.env.E2E_MOCK_LLM_PORT ?? 4310);
export const E2E_MOCK_CONNECTOR_PORT = Number(
  process.env.E2E_MOCK_CONNECTOR_PORT ?? 4311,
);

export const E2E_API_URL = `http://127.0.0.1:${E2E_API_PORT}`;
export const E2E_RUNTIME_URL = `http://127.0.0.1:${E2E_RUNTIME_PORT}`;
export const E2E_WEB_URL = `http://127.0.0.1:${E2E_WEB_PORT}`;
export const E2E_MOCK_LLM_URL = `http://127.0.0.1:${E2E_MOCK_LLM_PORT}/v1`;
export const E2E_MOCK_CONNECTOR_URL = `http://127.0.0.1:${E2E_MOCK_CONNECTOR_PORT}`;

export const E2E_DB_NAME = process.env.E2E_DB_NAME ?? "playcraft_e2e";
export const E2E_DB_URL =
  process.env.E2E_DATABASE_URL ??
  `postgres://pc:pc_dev_password@localhost:5432/${E2E_DB_NAME}`;
export const E2E_PG_ADMIN_URL =
  process.env.E2E_PG_ADMIN_URL ??
  "postgres://pc:pc_dev_password@localhost:5432/postgres";
export const E2E_REDIS_URL =
  process.env.E2E_REDIS_URL ?? "redis://localhost:6379/1";

export const E2E_ADMIN_USERNAME = "admin";
export const E2E_ADMIN_INITIAL_PASSWORD = "admin123";
export const E2E_ADMIN_PASSWORD = "E2eAdminPassword!123";
export const E2E_CALLBACK_SECRET = "e2e-playbook-callback-secret";
export const E2E_RUNTIME_TOKEN = "e2e-runtime-token";
