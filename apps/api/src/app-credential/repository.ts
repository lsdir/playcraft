import type {
  AppCredentialItem,
  AppCredentialLogItem,
  AppCredentialLogOutcome,
  AppCredentialPlaybookRef,
  AppCredentialStatus,
  AppCredentialStatusFilter,
  PaginatedResult,
  PlaybookAppCredentialGrantItem,
  TenantStatus,
} from "@pc/shared";
import {
  type SQL,
  and,
  count,
  desc,
  eq,
  gt,
  gte,
  ilike,
  inArray,
  isNull,
  lt,
  lte,
  or,
} from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { escapeLike } from "../db/query.ts";
import {
  appCredentialLogs,
  appCredentialPlaybooks,
  appCredentials,
  playbooks,
  tenants,
} from "../db/schema.ts";

export interface AppCredentialAuthRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly tenantCode: string;
  readonly tenantName: string;
  readonly tenantStatus: TenantStatus;
  readonly name: string;
  readonly rpsLimit: number | null;
  readonly status: AppCredentialStatus;
  readonly expiresAt: Date | null;
  readonly playbookIds: ReadonlySet<string>;
}

export interface ListAppCredentialsRepoFilter {
  readonly tenantId: string;
  readonly page: number;
  readonly pageSize: number;
  readonly keyword?: string;
  readonly status?: AppCredentialStatusFilter;
}

export interface CreateAppCredentialRepoInput {
  readonly tenantId: string;
  readonly name: string;
  readonly description: string;
  readonly keyHash: string;
  readonly rpsLimit: number | null;
  readonly expiresAt: Date | null;
  readonly playbookIds: readonly string[];
  readonly createdBy: string;
}

export interface UpdateAppCredentialRepoPatch {
  readonly name?: string;
  readonly description?: string;
  readonly rpsLimit?: number | null;
  readonly status?: AppCredentialStatus;
  readonly expiresAt?: Date | null;
  readonly playbookIds?: readonly string[];
  readonly updatedBy: string;
}

export interface AppendAppCredentialLogInput {
  readonly tenantId: string;
  readonly credentialId: string | null;
  readonly credentialName: string;
  readonly method: string;
  readonly path: string;
  readonly playbookCode: string;
  readonly statusCode: number;
  readonly outcome: AppCredentialLogOutcome;
  readonly errorCode: string;
  readonly traceId: string;
  readonly ip: string;
  readonly durationMs: number;
}

export interface ListAppCredentialLogsRepoFilter {
  readonly tenantId: string;
  readonly page: number;
  readonly pageSize: number;
  readonly credentialId?: string;
  readonly outcome?: AppCredentialLogOutcome;
  readonly playbookCode?: string;
  readonly traceId?: string;
  readonly from?: Date;
  readonly to?: Date;
}

export interface AppCredentialRepository {
  listPage(
    filter: ListAppCredentialsRepoFilter,
  ): Promise<PaginatedResult<AppCredentialItem>>;
  findById(tenantId: string, id: string): Promise<AppCredentialItem | null>;
  findAuthByKeyHash(keyHash: string): Promise<AppCredentialAuthRecord | null>;
  findPlaybookIdsInTenant(
    tenantId: string,
    playbookIds: readonly string[],
  ): Promise<string[]>;
  create(input: CreateAppCredentialRepoInput): Promise<AppCredentialItem>;
  update(
    tenantId: string,
    id: string,
    patch: UpdateAppCredentialRepoPatch,
  ): Promise<AppCredentialItem | null>;
  delete(tenantId: string, id: string): Promise<boolean>;
  listPlaybookGrants(
    tenantId: string,
    playbookId: string,
  ): Promise<PlaybookAppCredentialGrantItem[]>;
  addPlaybookGrant(
    tenantId: string,
    playbookId: string,
    credentialId: string,
  ): Promise<boolean>;
  removePlaybookGrant(
    tenantId: string,
    playbookId: string,
    credentialId: string,
  ): Promise<boolean>;
  appendLog(input: AppendAppCredentialLogInput): Promise<void>;
  listLogsPage(
    filter: ListAppCredentialLogsRepoFilter,
  ): Promise<PaginatedResult<AppCredentialLogItem>>;
  deleteLogsOlderThan(cutoff: Date): Promise<number>;
}

function toCredentialItem(
  row: typeof appCredentials.$inferSelect,
  boundPlaybooks: AppCredentialPlaybookRef[],
): AppCredentialItem {
  return {
    id: row.id,
    tenantId: row.tenantId,
    name: row.name,
    description: row.description,
    rpsLimit: row.rpsLimit ?? null,
    status: row.status,
    expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
    playbooks: boundPlaybooks,
    createdBy: row.createdBy,
    updatedBy: row.updatedBy,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toLogItem(
  row: typeof appCredentialLogs.$inferSelect,
): AppCredentialLogItem {
  return {
    id: row.id,
    tenantId: row.tenantId,
    credentialId: row.credentialId ?? null,
    credentialName: row.credentialName,
    method: row.method,
    path: row.path,
    playbookCode: row.playbookCode,
    statusCode: row.statusCode,
    outcome: row.outcome,
    errorCode: row.errorCode,
    traceId: row.traceId,
    ip: row.ip,
    durationMs: row.durationMs,
    createdAt: row.createdAt.toISOString(),
  };
}

export class DrizzleAppCredentialRepository implements AppCredentialRepository {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  async #loadPlaybooksByCredentialIds(
    credentialIds: readonly string[],
  ): Promise<Map<string, AppCredentialPlaybookRef[]>> {
    const map = new Map<string, AppCredentialPlaybookRef[]>();
    if (credentialIds.length === 0) return map;

    const rows = await this.#db
      .select({
        credentialId: appCredentialPlaybooks.credentialId,
        id: playbooks.id,
        code: playbooks.code,
        name: playbooks.name,
        status: playbooks.status,
      })
      .from(appCredentialPlaybooks)
      .innerJoin(playbooks, eq(playbooks.id, appCredentialPlaybooks.playbookId))
      .where(inArray(appCredentialPlaybooks.credentialId, [...credentialIds]))
      .orderBy(playbooks.name);

    for (const row of rows) {
      const list = map.get(row.credentialId) ?? [];
      list.push({
        id: row.id,
        code: row.code,
        name: row.name,
        status: row.status,
      });
      map.set(row.credentialId, list);
    }
    return map;
  }

  async listPage(
    filter: ListAppCredentialsRepoFilter,
  ): Promise<PaginatedResult<AppCredentialItem>> {
    const conditions: SQL[] = [eq(appCredentials.tenantId, filter.tenantId)];
    const now = new Date();

    if (filter.keyword) {
      const pattern = `%${escapeLike(filter.keyword)}%`;
      const kw = or(
        ilike(appCredentials.name, pattern),
        ilike(appCredentials.description, pattern),
      );
      if (kw) conditions.push(kw);
    }

    if (filter.status === "disabled") {
      conditions.push(eq(appCredentials.status, "disabled"));
    } else if (filter.status === "expired") {
      conditions.push(eq(appCredentials.status, "active"));
      conditions.push(lte(appCredentials.expiresAt, now));
    } else if (filter.status === "active") {
      conditions.push(eq(appCredentials.status, "active"));
      const notExpired = or(
        isNull(appCredentials.expiresAt),
        gt(appCredentials.expiresAt, now),
      );
      if (notExpired) conditions.push(notExpired);
    }

    const where = and(...conditions);
    const [totalRow] = await this.#db
      .select({ total: count() })
      .from(appCredentials)
      .where(where);
    const total = Number(totalRow?.total ?? 0);

    const rows = await this.#db
      .select()
      .from(appCredentials)
      .where(where)
      .orderBy(desc(appCredentials.updatedAt))
      .limit(filter.pageSize)
      .offset((filter.page - 1) * filter.pageSize);

    const playbookMap = await this.#loadPlaybooksByCredentialIds(
      rows.map((r) => r.id),
    );
    return {
      items: rows.map((row) =>
        toCredentialItem(row, playbookMap.get(row.id) ?? []),
      ),
      total,
      page: filter.page,
      pageSize: filter.pageSize,
    };
  }

  async findById(
    tenantId: string,
    id: string,
  ): Promise<AppCredentialItem | null> {
    const [row] = await this.#db
      .select()
      .from(appCredentials)
      .where(
        and(eq(appCredentials.tenantId, tenantId), eq(appCredentials.id, id)),
      )
      .limit(1);
    if (!row) return null;

    const playbookMap = await this.#loadPlaybooksByCredentialIds([row.id]);
    return toCredentialItem(row, playbookMap.get(row.id) ?? []);
  }

  async findAuthByKeyHash(
    keyHash: string,
  ): Promise<AppCredentialAuthRecord | null> {
    const [row] = await this.#db
      .select({
        id: appCredentials.id,
        tenantId: appCredentials.tenantId,
        tenantCode: tenants.code,
        tenantName: tenants.name,
        tenantStatus: tenants.status,
        name: appCredentials.name,
        rpsLimit: appCredentials.rpsLimit,
        status: appCredentials.status,
        expiresAt: appCredentials.expiresAt,
      })
      .from(appCredentials)
      .innerJoin(tenants, eq(tenants.id, appCredentials.tenantId))
      .where(eq(appCredentials.keyHash, keyHash))
      .limit(1);

    if (!row) return null;

    const boundRows = await this.#db
      .select({ playbookId: appCredentialPlaybooks.playbookId })
      .from(appCredentialPlaybooks)
      .where(eq(appCredentialPlaybooks.credentialId, row.id));

    return {
      id: row.id,
      tenantId: row.tenantId,
      tenantCode: row.tenantCode,
      tenantName: row.tenantName,
      tenantStatus: row.tenantStatus,
      name: row.name,
      rpsLimit: row.rpsLimit ?? null,
      status: row.status,
      expiresAt: row.expiresAt ?? null,
      playbookIds: new Set(boundRows.map((b) => b.playbookId)),
    };
  }

  async findPlaybookIdsInTenant(
    tenantId: string,
    playbookIds: readonly string[],
  ): Promise<string[]> {
    if (playbookIds.length === 0) return [];
    const rows = await this.#db
      .select({ id: playbooks.id })
      .from(playbooks)
      .where(
        and(
          eq(playbooks.tenantId, tenantId),
          inArray(playbooks.id, [...playbookIds]),
        ),
      );
    return rows.map((r) => r.id);
  }

  async create(
    input: CreateAppCredentialRepoInput,
  ): Promise<AppCredentialItem> {
    const created = await this.#db.transaction(async (tx) => {
      const [row] = await tx
        .insert(appCredentials)
        .values({
          tenantId: input.tenantId,
          name: input.name,
          description: input.description,
          keyHash: input.keyHash,
          rpsLimit: input.rpsLimit,
          status: "active",
          expiresAt: input.expiresAt,
          createdBy: input.createdBy,
          updatedBy: input.createdBy,
        })
        .returning();
      if (!row) {
        throw new Error("Failed to insert app credential");
      }

      if (input.playbookIds.length > 0) {
        await tx
          .insert(appCredentialPlaybooks)
          .values(
            input.playbookIds.map((playbookId) => ({
              credentialId: row.id,
              playbookId,
            })),
          )
          .onConflictDoNothing();
      }
      return row;
    });

    const playbookMap = await this.#loadPlaybooksByCredentialIds([created.id]);
    return toCredentialItem(created, playbookMap.get(created.id) ?? []);
  }

  async update(
    tenantId: string,
    id: string,
    patch: UpdateAppCredentialRepoPatch,
  ): Promise<AppCredentialItem | null> {
    const updated = await this.#db.transaction(async (tx) => {
      const [row] = await tx
        .update(appCredentials)
        .set({
          ...(patch.name !== undefined ? { name: patch.name } : {}),
          ...(patch.description !== undefined
            ? { description: patch.description }
            : {}),
          ...(patch.rpsLimit !== undefined ? { rpsLimit: patch.rpsLimit } : {}),
          ...(patch.status !== undefined ? { status: patch.status } : {}),
          ...(patch.expiresAt !== undefined
            ? { expiresAt: patch.expiresAt }
            : {}),
          updatedBy: patch.updatedBy,
          updatedAt: new Date(),
        })
        .where(
          and(eq(appCredentials.tenantId, tenantId), eq(appCredentials.id, id)),
        )
        .returning();

      if (!row) return null;

      if (patch.playbookIds !== undefined) {
        await tx
          .delete(appCredentialPlaybooks)
          .where(eq(appCredentialPlaybooks.credentialId, id));
        if (patch.playbookIds.length > 0) {
          await tx
            .insert(appCredentialPlaybooks)
            .values(
              patch.playbookIds.map((playbookId) => ({
                credentialId: id,
                playbookId,
              })),
            )
            .onConflictDoNothing();
        }
      }

      return row;
    });

    if (!updated) return null;
    const playbookMap = await this.#loadPlaybooksByCredentialIds([updated.id]);
    return toCredentialItem(updated, playbookMap.get(updated.id) ?? []);
  }

  async delete(tenantId: string, id: string): Promise<boolean> {
    const deleted = await this.#db
      .delete(appCredentials)
      .where(
        and(eq(appCredentials.tenantId, tenantId), eq(appCredentials.id, id)),
      )
      .returning({ id: appCredentials.id });
    return deleted.length > 0;
  }

  async listPlaybookGrants(
    tenantId: string,
    playbookId: string,
  ): Promise<PlaybookAppCredentialGrantItem[]> {
    const rows = await this.#db
      .select({
        credentialId: appCredentials.id,
        credentialName: appCredentials.name,
        description: appCredentials.description,
        status: appCredentials.status,
        rpsLimit: appCredentials.rpsLimit,
        expiresAt: appCredentials.expiresAt,
        grantedAt: appCredentialPlaybooks.createdAt,
      })
      .from(appCredentialPlaybooks)
      .innerJoin(
        appCredentials,
        eq(appCredentials.id, appCredentialPlaybooks.credentialId),
      )
      .where(
        and(
          eq(appCredentials.tenantId, tenantId),
          eq(appCredentialPlaybooks.playbookId, playbookId),
        ),
      )
      .orderBy(desc(appCredentialPlaybooks.createdAt));

    return rows.map((row) => ({
      credentialId: row.credentialId,
      credentialName: row.credentialName,
      description: row.description,
      status: row.status,
      rpsLimit: row.rpsLimit ?? null,
      expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
      grantedAt: row.grantedAt.toISOString(),
    }));
  }

  async #hasCredential(
    tenantId: string,
    credentialId: string,
  ): Promise<boolean> {
    const [cred] = await this.#db
      .select({ id: appCredentials.id })
      .from(appCredentials)
      .where(
        and(
          eq(appCredentials.tenantId, tenantId),
          eq(appCredentials.id, credentialId),
        ),
      )
      .limit(1);
    return Boolean(cred);
  }

  async addPlaybookGrant(
    tenantId: string,
    playbookId: string,
    credentialId: string,
  ): Promise<boolean> {
    if (!(await this.#hasCredential(tenantId, credentialId))) return false;

    await this.#db
      .insert(appCredentialPlaybooks)
      .values({ credentialId, playbookId })
      .onConflictDoNothing();
    return true;
  }

  async removePlaybookGrant(
    tenantId: string,
    playbookId: string,
    credentialId: string,
  ): Promise<boolean> {
    if (!(await this.#hasCredential(tenantId, credentialId))) return false;

    await this.#db
      .delete(appCredentialPlaybooks)
      .where(
        and(
          eq(appCredentialPlaybooks.credentialId, credentialId),
          eq(appCredentialPlaybooks.playbookId, playbookId),
        ),
      );
    return true;
  }

  async appendLog(input: AppendAppCredentialLogInput): Promise<void> {
    await this.#db.insert(appCredentialLogs).values({
      tenantId: input.tenantId,
      credentialId: input.credentialId,
      credentialName: input.credentialName,
      method: input.method,
      path: input.path,
      playbookCode: input.playbookCode,
      statusCode: input.statusCode,
      outcome: input.outcome,
      errorCode: input.errorCode,
      traceId: input.traceId,
      ip: input.ip,
      durationMs: input.durationMs,
    });
  }

  async listLogsPage(
    filter: ListAppCredentialLogsRepoFilter,
  ): Promise<PaginatedResult<AppCredentialLogItem>> {
    const conditions: SQL[] = [eq(appCredentialLogs.tenantId, filter.tenantId)];
    if (filter.credentialId) {
      conditions.push(eq(appCredentialLogs.credentialId, filter.credentialId));
    }
    if (filter.outcome) {
      conditions.push(eq(appCredentialLogs.outcome, filter.outcome));
    }
    if (filter.playbookCode) {
      conditions.push(
        ilike(
          appCredentialLogs.playbookCode,
          `%${escapeLike(filter.playbookCode)}%`,
        ),
      );
    }
    if (filter.traceId) {
      conditions.push(eq(appCredentialLogs.traceId, filter.traceId));
    }
    if (filter.from) {
      conditions.push(gte(appCredentialLogs.createdAt, filter.from));
    }
    if (filter.to) {
      conditions.push(lte(appCredentialLogs.createdAt, filter.to));
    }

    const where = and(...conditions);
    const [totalRow] = await this.#db
      .select({ total: count() })
      .from(appCredentialLogs)
      .where(where);
    const total = Number(totalRow?.total ?? 0);

    const rows = await this.#db
      .select()
      .from(appCredentialLogs)
      .where(where)
      .orderBy(desc(appCredentialLogs.createdAt))
      .limit(filter.pageSize)
      .offset((filter.page - 1) * filter.pageSize);

    return {
      items: rows.map(toLogItem),
      total,
      page: filter.page,
      pageSize: filter.pageSize,
    };
  }

  async deleteLogsOlderThan(cutoff: Date): Promise<number> {
    const deleted = await this.#db
      .delete(appCredentialLogs)
      .where(lt(appCredentialLogs.createdAt, cutoff))
      .returning({ id: appCredentialLogs.id });
    return deleted.length;
  }
}
