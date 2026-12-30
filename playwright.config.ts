import { defineConfig, devices } from "@playwright/test";
import {
  E2E_API_PORT,
  E2E_API_URL,
  E2E_CALLBACK_SECRET,
  E2E_DB_URL,
  E2E_MOCK_CONNECTOR_PORT,
  E2E_MOCK_LLM_PORT,
  E2E_REDIS_URL,
  E2E_RUNTIME_MAX_CONCURRENCY,
  E2E_RUNTIME_PORT,
  E2E_RUNTIME_URL,
  E2E_WEB_PORT,
  E2E_WEB_URL,
} from "./e2e/helpers/constants.ts";

export default defineConfig({
  testDir: "./e2e",
  testMatch: "**/*.spec.ts",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 45_000,
  expect: {
    timeout: 10_000,
  },
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: E2E_WEB_URL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    locale: "zh-CN",
    ...devices["Desktop Chrome"],
  },
  webServer: [
    {
      command: "node e2e/helpers/mock-upstreams.ts",
      url: `http://127.0.0.1:${E2E_MOCK_LLM_PORT}/health`,
      reuseExistingServer: false,
      timeout: 30_000,
      env: {
        E2E_MOCK_LLM_PORT: String(E2E_MOCK_LLM_PORT),
        E2E_MOCK_CONNECTOR_PORT: String(E2E_MOCK_CONNECTOR_PORT),
      },
    },
    {
      command: "pnpm --filter @pc/runtime start",
      url: `${E2E_RUNTIME_URL}/health`,
      reuseExistingServer: false,
      timeout: 30_000,
      env: {
        RUNTIME_HEALTH_PORT: String(E2E_RUNTIME_PORT),
        HOST: "127.0.0.1",
        REDIS_URL: E2E_REDIS_URL,
        RUNTIME_MAX_CONCURRENCY: String(E2E_RUNTIME_MAX_CONCURRENCY),
        RUNTIME_INTERACTIVE_CONCURRENCY: "4",
      },
    },
    {
      command: "node e2e/helpers/reset-db.ts && pnpm --filter @pc/api start",
      url: `${E2E_API_URL}/health`,
      reuseExistingServer: false,
      timeout: 45_000,
      env: {
        PORT: String(E2E_API_PORT),
        HOST: "127.0.0.1",
        DATABASE_URL: E2E_DB_URL,
        REDIS_URL: E2E_REDIS_URL,
        PLAYBOOK_CALLBACK_SECRET: E2E_CALLBACK_SECRET,
        PLAYBOOK_CALLBACK_URL: `${E2E_API_URL}/api/internal/playbooks/invoke`,
        PLAYBOOK_LLM_CALLBACK_URL: `${E2E_API_URL}/api/internal/playbooks/llm`,
      },
    },
    {
      command: "pnpm --filter @pc/web dev",
      url: E2E_WEB_URL,
      reuseExistingServer: false,
      timeout: 30_000,
      env: {
        VITE_DEV_PORT: String(E2E_WEB_PORT),
        VITE_API_PROXY_TARGET: E2E_API_URL,
      },
    },
  ],
});
