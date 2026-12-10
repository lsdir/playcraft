import path from "node:path";
import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { loadConfig } from "../config.ts";
import { createDatabase } from "./client.ts";

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const migrationsFolder = path.resolve(currentDir, "../../drizzle");

const config = loadConfig();
const { db, pool } = createDatabase(config.databaseUrl);

try {
  await migrate(db, { migrationsFolder });
  console.log("Database migrations applied.");
} finally {
  await pool.end();
}
