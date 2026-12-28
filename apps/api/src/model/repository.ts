import type {
  ModelDefinition,
  ModelProtocol,
  PaginatedResult,
} from "@pc/shared";
import { type SQL, and, asc, count, eq, ilike, inArray } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { escapeLike } from "../db/query.ts";
import { modelProviders } from "../db/schema.ts";

export interface ModelProviderListFilter {
  readonly tenantId: string;
  readonly page: number;
  readonly pageSize: number;
  readonly name?: string;
  readonly protocol?: ModelProtocol;
  readonly enabled?: boolean;
}

export interface ModelProviderRecord {
  id: string;
  tenantId: string;
  code: string;
  name: string;
  protocol: ModelProtocol;
  baseUrl: string;
  apiKeyEncrypted: string;
  apiKeyMasked: string;
  models: ModelDefinition[];
  enabled: boolean;
  description: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateModelProviderRecordInput {
  readonly tenantId: string;
  readonly code: string;
  readonly name: string;
  readonly protocol: ModelProtocol;
  readonly baseUrl: string;
  readonly apiKeyEncrypted: string;
  readonly apiKeyMasked: string;
  readonly models: ModelDefinition[];
  readonly enabled: boolean;
  readonly description: string;
}

export interface UpdateModelProviderRecordPatch {
  readonly name?: string;
  readonly protocol?: ModelProtocol;
  readonly baseUrl?: string;
  readonly apiKeyEncrypted?: string;
  readonly apiKeyMasked?: string;
  readonly models?: ModelDefinition[];
  readonly enabled?: boolean;
  readonly description?: string;
}

export interface ModelProviderRepository {
  listByTenant(tenantId: string): Promise<ModelProviderRecord[]>;
  listPage(
    filter: ModelProviderListFilter,
  ): Promise<PaginatedResult<ModelProviderRecord>>;
  findById(tenantId: string, id: string): Promise<ModelProviderRecord | null>;
  findByIds(
    tenantId: string,
    ids: readonly string[],
  ): Promise<ModelProviderRecord[]>;
  findByCode(
    tenantId: string,
    code: string,
  ): Promise<ModelProviderRecord | null>;
  findByName(
    tenantId: string,
    name: string,
  ): Promise<ModelProviderRecord | null>;
  create(input: CreateModelProviderRecordInput): Promise<ModelProviderRecord>;
  update(
    tenantId: string,
    id: string,
    patch: UpdateModelProviderRecordPatch,
  ): Promise<ModelProviderRecord | null>;
  delete(tenantId: string, id: string): Promise<boolean>;
}

export class PgModelProviderRepository implements ModelProviderRepository {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  async listByTenant(tenantId: string): Promise<ModelProviderRecord[]> {
    return this.#db
      .select()
      .from(modelProviders)
      .where(eq(modelProviders.tenantId, tenantId))
      .orderBy(asc(modelProviders.createdAt), asc(modelProviders.id));
  }

  async listPage(
    filter: ModelProviderListFilter,
  ): Promise<PaginatedResult<ModelProviderRecord>> {
    const conditions: SQL[] = [eq(modelProviders.tenantId, filter.tenantId)];
    if (filter.name) {
      conditions.push(
        ilike(modelProviders.name, `%${escapeLike(filter.name)}%`),
      );
    }
    if (filter.protocol) {
      conditions.push(eq(modelProviders.protocol, filter.protocol));
    }
    if (filter.enabled !== undefined) {
      conditions.push(eq(modelProviders.enabled, filter.enabled));
    }

    const whereClause = and(...conditions);
    const offset = (filter.page - 1) * filter.pageSize;

    const [countRows, rows] = await Promise.all([
      this.#db
        .select({ total: count() })
        .from(modelProviders)
        .where(whereClause),
      this.#db
        .select()
        .from(modelProviders)
        .where(whereClause)
        .orderBy(asc(modelProviders.createdAt), asc(modelProviders.id))
        .limit(filter.pageSize)
        .offset(offset),
    ]);

    return {
      items: rows,
      total: Number(countRows[0]?.total ?? 0),
      page: filter.page,
      pageSize: filter.pageSize,
    };
  }

  async findById(
    tenantId: string,
    id: string,
  ): Promise<ModelProviderRecord | null> {
    const rows = await this.#db
      .select()
      .from(modelProviders)
      .where(
        and(eq(modelProviders.tenantId, tenantId), eq(modelProviders.id, id)),
      )
      .limit(1);
    return rows[0] ?? null;
  }

  async findByIds(
    tenantId: string,
    ids: readonly string[],
  ): Promise<ModelProviderRecord[]> {
    const uniqueIds = Array.from(new Set(ids.filter(Boolean)));
    if (uniqueIds.length === 0) return [];
    return this.#db
      .select()
      .from(modelProviders)
      .where(
        and(
          eq(modelProviders.tenantId, tenantId),
          inArray(modelProviders.id, uniqueIds),
        ),
      );
  }

  async findByCode(
    tenantId: string,
    code: string,
  ): Promise<ModelProviderRecord | null> {
    const rows = await this.#db
      .select()
      .from(modelProviders)
      .where(
        and(
          eq(modelProviders.tenantId, tenantId),
          eq(modelProviders.code, code),
        ),
      )
      .limit(1);
    return rows[0] ?? null;
  }

  async findByName(
    tenantId: string,
    name: string,
  ): Promise<ModelProviderRecord | null> {
    const rows = await this.#db
      .select()
      .from(modelProviders)
      .where(
        and(
          eq(modelProviders.tenantId, tenantId),
          eq(modelProviders.name, name),
        ),
      )
      .limit(1);
    return rows[0] ?? null;
  }

  async create(
    input: CreateModelProviderRecordInput,
  ): Promise<ModelProviderRecord> {
    const inserted = await this.#db
      .insert(modelProviders)
      .values({
        tenantId: input.tenantId,
        code: input.code,
        name: input.name,
        protocol: input.protocol,
        baseUrl: input.baseUrl,
        apiKeyEncrypted: input.apiKeyEncrypted,
        apiKeyMasked: input.apiKeyMasked,
        models: input.models,
        enabled: input.enabled,
        description: input.description,
      })
      .returning();

    const created = inserted[0];
    if (!created) {
      throw new Error("Failed to insert model provider");
    }
    return created;
  }

  async update(
    tenantId: string,
    id: string,
    patch: UpdateModelProviderRecordPatch,
  ): Promise<ModelProviderRecord | null> {
    const updates: Partial<typeof modelProviders.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (patch.name !== undefined) updates.name = patch.name;
    if (patch.protocol !== undefined) updates.protocol = patch.protocol;
    if (patch.baseUrl !== undefined) updates.baseUrl = patch.baseUrl;
    if (patch.apiKeyEncrypted !== undefined) {
      updates.apiKeyEncrypted = patch.apiKeyEncrypted;
    }
    if (patch.apiKeyMasked !== undefined) {
      updates.apiKeyMasked = patch.apiKeyMasked;
    }
    if (patch.models !== undefined) updates.models = patch.models;
    if (patch.enabled !== undefined) updates.enabled = patch.enabled;
    if (patch.description !== undefined) {
      updates.description = patch.description;
    }

    const rows = await this.#db
      .update(modelProviders)
      .set(updates)
      .where(
        and(eq(modelProviders.tenantId, tenantId), eq(modelProviders.id, id)),
      )
      .returning();
    return rows[0] ?? null;
  }

  async delete(tenantId: string, id: string): Promise<boolean> {
    const deleted = await this.#db
      .delete(modelProviders)
      .where(
        and(eq(modelProviders.tenantId, tenantId), eq(modelProviders.id, id)),
      )
      .returning({ id: modelProviders.id });
    return deleted.length > 0;
  }
}
