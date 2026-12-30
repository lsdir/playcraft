import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  E2E_DB_NAME,
  E2E_DB_URL,
  E2E_PG_ADMIN_URL,
  E2E_REDIS_URL,
} from "./constants.ts";

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(currentDir, "../..");
const requireFromApi = createRequire(
  path.join(repoRoot, "apps/api/package.json"),
);
const pg = requireFromApi("pg") as {
  Client: new (opts: { connectionString: string }) => {
    connect(): Promise<void>;
    query(
      sql: string,
      params?: unknown[],
    ): Promise<{
      rows: Array<Record<string, unknown>>;
      rowCount: number | null;
    }>;
    end(): Promise<void>;
  };
};
const { default: Redis } = requireFromApi("ioredis") as {
  default: new (
    url: string,
  ) => {
    flushdb(): Promise<unknown>;
    quit(): Promise<unknown>;
  };
};

function resolveSafeTargetDbName(): string {
  const urlDbName = decodeURIComponent(
    new URL(E2E_DB_URL).pathname.replace(/^\/+/, ""),
  );
  if (
    !urlDbName ||
    !/^[a-z0-9_]+$/i.test(urlDbName) ||
    !urlDbName.toLowerCase().includes("e2e")
  ) {
    throw new Error(
      `Refusing to reset non-E2E database from E2E_DB_URL: "${urlDbName}"`,
    );
  }
  if (urlDbName !== E2E_DB_NAME) {
    throw new Error(
      `E2E_DB_NAME ("${E2E_DB_NAME}") does not match E2E_DB_URL database ("${urlDbName}")`,
    );
  }
  return urlDbName;
}

async function ensureCleanDatabase(): Promise<void> {
  const targetDb = resolveSafeTargetDbName();

  const adminClient = new pg.Client({ connectionString: E2E_PG_ADMIN_URL });
  await adminClient.connect();
  try {
    const existsRes = await adminClient.query(
      "SELECT 1 FROM pg_database WHERE datname = $1",
      [targetDb],
    );
    if (existsRes.rowCount === 0) {
      await adminClient.query(`CREATE DATABASE "${targetDb}"`);
    }
  } finally {
    await adminClient.end();
  }

  const testClient = new pg.Client({ connectionString: E2E_DB_URL });
  await testClient.connect();
  try {
    await testClient.query("DROP SCHEMA IF EXISTS drizzle CASCADE");
    await testClient.query("DROP SCHEMA IF EXISTS public CASCADE");
    await testClient.query("CREATE SCHEMA public");
  } finally {
    await testClient.end();
  }
}

async function flushE2eRedis(): Promise<void> {
  // Require an explicit positive integer Redis DB index to avoid touching default DB 0.
  const dbIndex = new URL(E2E_REDIS_URL).pathname.replace(/^\//, "");
  if (!/^[1-9]\d*$/.test(dbIndex)) {
    throw new Error(
      `Refusing to flush Redis DB "${dbIndex || "0"}" (must be a positive integer): ${E2E_REDIS_URL}`,
    );
  }
  const redis = new Redis(E2E_REDIS_URL);
  try {
    await redis.flushdb();
  } finally {
    await redis.quit();
  }
}

await ensureCleanDatabase();
await flushE2eRedis();

execFileSync("pnpm", ["--filter", "@pc/api", "db:migrate"], {
  cwd: repoRoot,
  stdio: "inherit",
  env: {
    ...process.env,
    DATABASE_URL: E2E_DB_URL,
  },
});
