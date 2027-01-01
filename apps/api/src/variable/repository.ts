import { and, count, desc, eq, ilike } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import type * as schema from "../db/schema.ts";
import { variableApps, variables } from "../db/schema.ts";

export interface VariableAppRecord {
  id: string;
  tenantId: string;
  code: string;
  name: string;
  description: string;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface VariableRecord {
  id: string;
  tenantId: string;
  appId: string;
  key: string;
  encrypted: boolean;
  value: string;
  description: string;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface ListVariableAppsFilter {
  tenantId: string;
  name?: string;
  code?: string;
  page: number;
  pageSize: number;
}

export interface ListVariablesFilter {
  tenantId: string;
  appId: string;
  key?: string;
  encrypted?: boolean;
  page: number;
  pageSize: number;
}

export interface VariableRepository {
  listApps(
    filter: ListVariableAppsFilter,
  ): Promise<{ items: VariableAppRecord[]; total: number }>;
  findAppById(tenantId: string, id: string): Promise<VariableAppRecord | null>;
  findAppByCode(
    tenantId: string,
    code: string,
  ): Promise<VariableAppRecord | null>;
  createApp(input: {
    tenantId: string;
    code: string;
    name: string;
    description: string;
    actor: string;
  }): Promise<VariableAppRecord>;
  updateApp(input: {
    tenantId: string;
    id: string;
    name?: string;
    description?: string;
    actor: string;
  }): Promise<VariableAppRecord | null>;
  deleteApp(tenantId: string, id: string): Promise<boolean>;

  listVariables(
    filter: ListVariablesFilter,
  ): Promise<{ items: VariableRecord[]; total: number }>;
  listAllTenantVariablesWithAppCode(
    tenantId: string,
  ): Promise<Array<{ appCode: string; variable: VariableRecord }>>;
  findVariableById(
    tenantId: string,
    appId: string,
    id: string,
  ): Promise<VariableRecord | null>;
  findVariableByKey(
    tenantId: string,
    appId: string,
    key: string,
  ): Promise<VariableRecord | null>;
  createVariable(input: {
    tenantId: string;
    appId: string;
    key: string;
    encrypted: boolean;
    value: string;
    description: string;
    actor: string;
  }): Promise<VariableRecord>;
  updateVariable(input: {
    tenantId: string;
    appId: string;
    id: string;
    encrypted?: boolean;
    value?: string;
    description?: string;
    actor: string;
  }): Promise<VariableRecord | null>;
  deleteVariable(tenantId: string, appId: string, id: string): Promise<boolean>;
}

function escapeLike(raw: string): string {
  return raw.replace(/[\\%_]/g, "\\$&");
}

// biome-ignore lint/suspicious/noExplicitAny: supports node-postgres Drizzle instance generically
type DbClient = PgDatabase<any, typeof schema>;

export class DrizzleVariableRepository implements VariableRepository {
  readonly #db: DbClient;

  constructor(db: DbClient) {
    this.#db = db;
  }

  async listApps(
    filter: ListVariableAppsFilter,
  ): Promise<{ items: VariableAppRecord[]; total: number }> {
    const conditions = [eq(variableApps.tenantId, filter.tenantId)];
    if (filter.name?.trim()) {
      conditions.push(
        ilike(variableApps.name, `%${escapeLike(filter.name.trim())}%`),
      );
    }
    if (filter.code?.trim()) {
      conditions.push(
        ilike(variableApps.code, `%${escapeLike(filter.code.trim())}%`),
      );
    }
    const whereClause = and(...conditions);
    const offset = (filter.page - 1) * filter.pageSize;

    const [totalRow, items] = await Promise.all([
      this.#db.select({ total: count() }).from(variableApps).where(whereClause),
      this.#db
        .select()
        .from(variableApps)
        .where(whereClause)
        .orderBy(desc(variableApps.updatedAt))
        .limit(filter.pageSize)
        .offset(offset),
    ]);

    return { items, total: Number(totalRow[0]?.total ?? 0) };
  }

  async findAppById(
    tenantId: string,
    id: string,
  ): Promise<VariableAppRecord | null> {
    const [row] = await this.#db
      .select()
      .from(variableApps)
      .where(and(eq(variableApps.tenantId, tenantId), eq(variableApps.id, id)))
      .limit(1);
    return row ?? null;
  }

  async findAppByCode(
    tenantId: string,
    code: string,
  ): Promise<VariableAppRecord | null> {
    const [row] = await this.#db
      .select()
      .from(variableApps)
      .where(
        and(eq(variableApps.tenantId, tenantId), eq(variableApps.code, code)),
      )
      .limit(1);
    return row ?? null;
  }

  async createApp(input: {
    tenantId: string;
    code: string;
    name: string;
    description: string;
    actor: string;
  }): Promise<VariableAppRecord> {
    const [row] = await this.#db
      .insert(variableApps)
      .values({
        tenantId: input.tenantId,
        code: input.code,
        name: input.name,
        description: input.description,
        createdBy: input.actor,
        updatedBy: input.actor,
      })
      .returning();
    if (!row) throw new Error("Failed to insert tenant variable app");
    return row;
  }

  async updateApp(input: {
    tenantId: string;
    id: string;
    name?: string;
    description?: string;
    actor: string;
  }): Promise<VariableAppRecord | null> {
    const updates: Partial<typeof variableApps.$inferInsert> = {
      updatedBy: input.actor,
      updatedAt: new Date(),
    };
    if (input.name !== undefined) updates.name = input.name;
    if (input.description !== undefined)
      updates.description = input.description;

    const [row] = await this.#db
      .update(variableApps)
      .set(updates)
      .where(
        and(
          eq(variableApps.tenantId, input.tenantId),
          eq(variableApps.id, input.id),
        ),
      )
      .returning();
    return row ?? null;
  }

  async deleteApp(tenantId: string, id: string): Promise<boolean> {
    const [row] = await this.#db
      .delete(variableApps)
      .where(and(eq(variableApps.tenantId, tenantId), eq(variableApps.id, id)))
      .returning({ id: variableApps.id });
    return Boolean(row);
  }

  async listVariables(
    filter: ListVariablesFilter,
  ): Promise<{ items: VariableRecord[]; total: number }> {
    const conditions = [
      eq(variables.tenantId, filter.tenantId),
      eq(variables.appId, filter.appId),
    ];
    if (filter.key?.trim()) {
      conditions.push(
        ilike(variables.key, `%${escapeLike(filter.key.trim())}%`),
      );
    }
    if (filter.encrypted !== undefined) {
      conditions.push(eq(variables.encrypted, filter.encrypted));
    }
    const whereClause = and(...conditions);
    const offset = (filter.page - 1) * filter.pageSize;

    const [totalRow, items] = await Promise.all([
      this.#db.select({ total: count() }).from(variables).where(whereClause),
      this.#db
        .select()
        .from(variables)
        .where(whereClause)
        .orderBy(desc(variables.updatedAt))
        .limit(filter.pageSize)
        .offset(offset),
    ]);

    return { items, total: Number(totalRow[0]?.total ?? 0) };
  }

  async listAllTenantVariablesWithAppCode(
    tenantId: string,
  ): Promise<Array<{ appCode: string; variable: VariableRecord }>> {
    const rows = await this.#db
      .select({
        appCode: variableApps.code,
        variable: variables,
      })
      .from(variables)
      .innerJoin(variableApps, eq(variables.appId, variableApps.id))
      .where(eq(variables.tenantId, tenantId));
    return rows;
  }

  async findVariableById(
    tenantId: string,
    appId: string,
    id: string,
  ): Promise<VariableRecord | null> {
    const [row] = await this.#db
      .select()
      .from(variables)
      .where(
        and(
          eq(variables.tenantId, tenantId),
          eq(variables.appId, appId),
          eq(variables.id, id),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  async findVariableByKey(
    tenantId: string,
    appId: string,
    key: string,
  ): Promise<VariableRecord | null> {
    const [row] = await this.#db
      .select()
      .from(variables)
      .where(
        and(
          eq(variables.tenantId, tenantId),
          eq(variables.appId, appId),
          eq(variables.key, key),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  async createVariable(input: {
    tenantId: string;
    appId: string;
    key: string;
    encrypted: boolean;
    value: string;
    description: string;
    actor: string;
  }): Promise<VariableRecord> {
    const [row] = await this.#db
      .insert(variables)
      .values({
        tenantId: input.tenantId,
        appId: input.appId,
        key: input.key,
        encrypted: input.encrypted,
        value: input.value,
        description: input.description,
        createdBy: input.actor,
        updatedBy: input.actor,
      })
      .returning();
    if (!row) throw new Error("Failed to insert tenant variable");
    await this.#db
      .update(variableApps)
      .set({ updatedAt: new Date(), updatedBy: input.actor })
      .where(
        and(
          eq(variableApps.tenantId, input.tenantId),
          eq(variableApps.id, input.appId),
        ),
      );
    return row;
  }

  async updateVariable(input: {
    tenantId: string;
    appId: string;
    id: string;
    encrypted?: boolean;
    value?: string;
    description?: string;
    actor: string;
  }): Promise<VariableRecord | null> {
    const updates: Partial<typeof variables.$inferInsert> = {
      updatedBy: input.actor,
      updatedAt: new Date(),
    };
    if (input.encrypted !== undefined) updates.encrypted = input.encrypted;
    if (input.value !== undefined) updates.value = input.value;
    if (input.description !== undefined)
      updates.description = input.description;

    const [row] = await this.#db
      .update(variables)
      .set(updates)
      .where(
        and(
          eq(variables.tenantId, input.tenantId),
          eq(variables.appId, input.appId),
          eq(variables.id, input.id),
        ),
      )
      .returning();
    if (!row) return null;
    await this.#db
      .update(variableApps)
      .set({ updatedAt: new Date(), updatedBy: input.actor })
      .where(
        and(
          eq(variableApps.tenantId, input.tenantId),
          eq(variableApps.id, input.appId),
        ),
      );
    return row;
  }

  async deleteVariable(
    tenantId: string,
    appId: string,
    id: string,
  ): Promise<boolean> {
    const [row] = await this.#db
      .delete(variables)
      .where(
        and(
          eq(variables.tenantId, tenantId),
          eq(variables.appId, appId),
          eq(variables.id, id),
        ),
      )
      .returning({ id: variables.id });
    return Boolean(row);
  }
}
