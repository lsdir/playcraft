import type {
  ConnectorConfig,
  ConnectorDraft,
  ConnectorGrantSubjectType,
  ConnectorSchemas,
  ConnectorStatus,
  ConnectorType,
  PaginatedResult,
  PlaybookIcon,
} from "@pc/shared";
import { and, count, desc, eq, ilike, inArray, or, sql } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { escapeLike } from "../db/query.ts";
import {
  connectorGrants,
  connectorVersions,
  connectors,
  playbookVersions,
  roles,
  users,
} from "../db/schema.ts";

export interface ConnectorRecord {
  id: string;
  tenantId: string;
  code: string;
  name: string;
  description: string;
  icon: PlaybookIcon | null;
  type: ConnectorType;
  status: ConnectorStatus;
  activeVersionId: string | null;
  draft: ConnectorDraft | null;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface ConnectorVersionRecord {
  id: string;
  tenantId: string;
  connectorId: string;
  version: number;
  config: ConnectorConfig;
  schemas: ConnectorSchemas;
  changelog: string;
  createdBy: string;
  createdAt: Date;
}

export interface ConnectorGrantRecord {
  id: string;
  tenantId: string;
  connectorId: string;
  subjectType: ConnectorGrantSubjectType;
  subjectId: string;
  subjectLabel?: string;
  createdBy: string;
  createdAt: Date;
}

export interface ConnectorListFilter {
  readonly tenantId: string;
  readonly page: number;
  readonly pageSize: number;
  readonly keyword?: string;
  readonly type?: ConnectorType;
  readonly status?: ConnectorStatus;
  readonly allowedConnectorIds?: readonly string[];
}

export interface ConnectorListRow {
  connector: ConnectorRecord;
  activeVersion: { id: string; version: number } | null;
}

export interface CreateConnectorInput {
  tenantId: string;
  code: string;
  name: string;
  description: string;
  icon: PlaybookIcon | null;
  type: ConnectorType;
  draft: ConnectorDraft;
  createdBy: string;
}

export interface UpdateConnectorPatch {
  name?: string;
  description?: string;
  icon?: PlaybookIcon | null;
  status?: ConnectorStatus;
  draft?: ConnectorDraft | null;
  updatedBy: string;
}

export interface ConnectorRepository {
  list(filter: ConnectorListFilter): Promise<PaginatedResult<ConnectorListRow>>;
  findById(tenantId: string, id: string): Promise<ConnectorRecord | null>;
  findByCode(tenantId: string, code: string): Promise<ConnectorRecord | null>;
  listVersions(
    tenantId: string,
    connectorId: string,
  ): Promise<ConnectorVersionRecord[]>;
  findVersionById(
    tenantId: string,
    versionId: string,
  ): Promise<ConnectorVersionRecord | null>;
  listPlaybookVersionBindings(
    tenantId: string,
    playbookVersionId: string,
  ): Promise<
    Array<{
      alias: string;
      connectorVersionId: string;
      connectorId: string;
      connectorCode: string;
      connectorName: string;
      connectorVersion: number;
      type: ConnectorType;
    }>
  >;
  replacePlaybookVersionBindings(
    tenantId: string,
    playbookVersionId: string,
    bindings: Array<{ alias: string; connectorVersionId: string }>,
  ): Promise<void>;
  listGrants(
    tenantId: string,
    connectorId: string,
  ): Promise<ConnectorGrantRecord[]>;
  listGrantedConnectorIds(
    tenantId: string,
    userId: string,
    roleIds: readonly string[],
  ): Promise<string[]>;
  hasConnectorAccess(
    tenantId: string,
    connectorId: string,
    userId: string,
    roleIds: readonly string[],
  ): Promise<boolean>;
  countPlaybookReferences(
    tenantId: string,
    connectorId: string,
  ): Promise<number>;
  create(input: CreateConnectorInput): Promise<ConnectorRecord>;
  update(
    tenantId: string,
    id: string,
    patch: UpdateConnectorPatch,
  ): Promise<ConnectorRecord | null>;
  remove(tenantId: string, id: string): Promise<boolean>;
  publish(input: {
    tenantId: string;
    connectorId: string;
    changelog: string;
    createdBy: string;
  }): Promise<{
    connector: ConnectorRecord;
    version: ConnectorVersionRecord;
  } | null>;
  resetDraft(
    tenantId: string,
    connectorId: string,
    updatedBy: string,
  ): Promise<ConnectorRecord | null>;
  addGrant(input: {
    tenantId: string;
    connectorId: string;
    subjectType: ConnectorGrantSubjectType;
    subjectId: string;
    createdBy: string;
  }): Promise<ConnectorGrantRecord>;
  removeGrant(
    tenantId: string,
    connectorId: string,
    subjectType: ConnectorGrantSubjectType,
    subjectId: string,
  ): Promise<boolean>;
}

function decodeConnectorRow(
  row: typeof connectors.$inferSelect,
): ConnectorRecord {
  return {
    ...row,
    draft: row.draft ? (JSON.parse(row.draft) as ConnectorDraft) : null,
  };
}

export class DrizzleConnectorRepository implements ConnectorRepository {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  async list(
    filter: ConnectorListFilter,
  ): Promise<PaginatedResult<ConnectorListRow>> {
    const conditions = [eq(connectors.tenantId, filter.tenantId)];
    if (filter.allowedConnectorIds) {
      if (filter.allowedConnectorIds.length === 0) {
        return {
          items: [],
          total: 0,
          page: filter.page,
          pageSize: filter.pageSize,
        };
      }
      conditions.push(inArray(connectors.id, [...filter.allowedConnectorIds]));
    }
    if (filter.type) {
      conditions.push(eq(connectors.type, filter.type));
    }
    if (filter.status) {
      conditions.push(eq(connectors.status, filter.status));
    }
    const kw = filter.keyword?.trim();
    if (kw) {
      const pattern = `%${escapeLike(kw)}%`;
      const kwCond = or(
        ilike(connectors.name, pattern),
        ilike(connectors.code, pattern),
      );
      if (kwCond) conditions.push(kwCond);
    }

    const where = and(...conditions);
    const offset = (filter.page - 1) * filter.pageSize;

    const [totalRow] = await this.#db
      .select({ total: count() })
      .from(connectors)
      .where(where);

    const rows = await this.#db
      .select({
        connector: connectors,
        activeVersionId: connectorVersions.id,
        activeVersionNumber: connectorVersions.version,
      })
      .from(connectors)
      .leftJoin(
        connectorVersions,
        eq(connectorVersions.id, connectors.activeVersionId),
      )
      .where(where)
      .orderBy(desc(connectors.updatedAt), desc(connectors.id))
      .limit(filter.pageSize)
      .offset(offset);

    return {
      items: rows.map((row) => ({
        connector: decodeConnectorRow(row.connector),
        activeVersion:
          row.activeVersionId && row.activeVersionNumber !== null
            ? { id: row.activeVersionId, version: row.activeVersionNumber }
            : null,
      })),
      total: Number(totalRow?.total ?? 0),
      page: filter.page,
      pageSize: filter.pageSize,
    };
  }

  async findById(
    tenantId: string,
    id: string,
  ): Promise<ConnectorRecord | null> {
    const [row] = await this.#db
      .select()
      .from(connectors)
      .where(and(eq(connectors.tenantId, tenantId), eq(connectors.id, id)))
      .limit(1);
    return row ? decodeConnectorRow(row) : null;
  }

  async findByCode(
    tenantId: string,
    code: string,
  ): Promise<ConnectorRecord | null> {
    const [row] = await this.#db
      .select()
      .from(connectors)
      .where(and(eq(connectors.tenantId, tenantId), eq(connectors.code, code)))
      .limit(1);
    return row ? decodeConnectorRow(row) : null;
  }

  async listVersions(
    tenantId: string,
    connectorId: string,
  ): Promise<ConnectorVersionRecord[]> {
    return this.#db
      .select()
      .from(connectorVersions)
      .where(
        and(
          eq(connectorVersions.tenantId, tenantId),
          eq(connectorVersions.connectorId, connectorId),
        ),
      )
      .orderBy(desc(connectorVersions.version));
  }

  async findVersionById(
    tenantId: string,
    versionId: string,
  ): Promise<ConnectorVersionRecord | null> {
    const [row] = await this.#db
      .select()
      .from(connectorVersions)
      .where(
        and(
          eq(connectorVersions.tenantId, tenantId),
          eq(connectorVersions.id, versionId),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  async listPlaybookVersionBindings(
    tenantId: string,
    playbookVersionId: string,
  ) {
    const [versionRow] = await this.#db
      .select({ design: playbookVersions.design })
      .from(playbookVersions)
      .where(
        and(
          eq(playbookVersions.tenantId, tenantId),
          eq(playbookVersions.id, playbookVersionId),
        ),
      )
      .limit(1);

    const rawBindings = versionRow?.design?.dependencies?.connectors ?? [];
    if (rawBindings.length === 0) return [];

    const versionIds = rawBindings.map((b) => b.connectorVersionId);
    const metaRows = await this.#db
      .select({
        connectorVersionId: connectorVersions.id,
        connectorId: connectors.id,
        connectorCode: connectors.code,
        connectorName: connectors.name,
        connectorVersion: connectorVersions.version,
        type: connectors.type,
      })
      .from(connectorVersions)
      .innerJoin(connectors, eq(connectors.id, connectorVersions.connectorId))
      .where(
        and(
          eq(connectorVersions.tenantId, tenantId),
          inArray(connectorVersions.id, versionIds),
        ),
      );

    const metaMap = new Map(metaRows.map((m) => [m.connectorVersionId, m]));
    return rawBindings
      .map((b) => {
        const meta = metaMap.get(b.connectorVersionId);
        if (!meta) return null;
        return {
          alias: b.alias,
          connectorVersionId: b.connectorVersionId,
          connectorId: meta.connectorId,
          connectorCode: meta.connectorCode,
          connectorName: meta.connectorName,
          connectorVersion: meta.connectorVersion,
          type: meta.type,
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);
  }

  async replacePlaybookVersionBindings(
    tenantId: string,
    playbookVersionId: string,
    bindings: Array<{ alias: string; connectorVersionId: string }>,
  ): Promise<void> {
    await this.#db.transaction(async (tx) => {
      const [existing] = await tx
        .select({ design: playbookVersions.design })
        .from(playbookVersions)
        .where(
          and(
            eq(playbookVersions.tenantId, tenantId),
            eq(playbookVersions.id, playbookVersionId),
          ),
        )
        .limit(1);
      if (!existing) return;

      let connectorIdByVersionId = new Map<string, string>();
      if (bindings.length > 0) {
        const versionRows = await tx
          .select({
            id: connectorVersions.id,
            connectorId: connectorVersions.connectorId,
          })
          .from(connectorVersions)
          .where(
            and(
              eq(connectorVersions.tenantId, tenantId),
              inArray(
                connectorVersions.id,
                bindings.map((b) => b.connectorVersionId),
              ),
            ),
          );
        connectorIdByVersionId = new Map(
          versionRows.map((v) => [v.id, v.connectorId]),
        );
      }

      const nextConnectors = bindings.map((b) => ({
        alias: b.alias,
        connectorId: connectorIdByVersionId.get(b.connectorVersionId) ?? "",
        connectorVersionId: b.connectorVersionId,
      }));

      await tx
        .update(playbookVersions)
        .set({
          design: {
            ...existing.design,
            dependencies: {
              connectors: nextConnectors,
              playbooks: existing.design?.dependencies?.playbooks ?? [],
              models: existing.design?.dependencies?.models ?? [],
            },
          },
        })
        .where(
          and(
            eq(playbookVersions.tenantId, tenantId),
            eq(playbookVersions.id, playbookVersionId),
          ),
        );
    });
  }

  async listGrants(
    tenantId: string,
    connectorId: string,
  ): Promise<ConnectorGrantRecord[]> {
    const rows = await this.#db
      .select()
      .from(connectorGrants)
      .where(
        and(
          eq(connectorGrants.tenantId, tenantId),
          eq(connectorGrants.connectorId, connectorId),
        ),
      )
      .orderBy(desc(connectorGrants.createdAt));

    const userIds = rows
      .filter((r) => r.subjectType === "user")
      .map((r) => r.subjectId);
    const roleIds = rows
      .filter((r) => r.subjectType === "role")
      .map((r) => r.subjectId);

    const userLabels = new Map<string, string>();
    if (userIds.length > 0) {
      const userRows = await this.#db
        .select({
          id: users.id,
          username: users.username,
          nickName: users.nickName,
        })
        .from(users)
        .where(inArray(users.id, userIds));
      for (const u of userRows) {
        userLabels.set(
          u.id,
          u.nickName ? `${u.nickName} (${u.username})` : u.username,
        );
      }
    }

    const roleLabels = new Map<string, string>();
    if (roleIds.length > 0) {
      const roleRows = await this.#db
        .select({
          id: roles.id,
          code: roles.code,
          description: roles.description,
        })
        .from(roles)
        .where(inArray(roles.id, roleIds));
      for (const r of roleRows) {
        roleLabels.set(
          r.id,
          r.description ? `${r.description} (${r.code})` : r.code,
        );
      }
    }

    return rows.map((row) => ({
      ...row,
      subjectLabel:
        row.subjectType === "user"
          ? (userLabels.get(row.subjectId) ?? row.subjectId)
          : (roleLabels.get(row.subjectId) ?? row.subjectId),
    }));
  }

  async listGrantedConnectorIds(
    tenantId: string,
    userId: string,
    roleIds: readonly string[],
  ): Promise<string[]> {
    const subjectConds = [
      and(
        eq(connectorGrants.subjectType, "user"),
        eq(connectorGrants.subjectId, userId),
      ),
    ];
    if (roleIds.length > 0) {
      subjectConds.push(
        and(
          eq(connectorGrants.subjectType, "role"),
          inArray(connectorGrants.subjectId, [...roleIds]),
        ),
      );
    }
    const rows = await this.#db
      .selectDistinct({ connectorId: connectorGrants.connectorId })
      .from(connectorGrants)
      .where(and(eq(connectorGrants.tenantId, tenantId), or(...subjectConds)));
    return rows.map((r) => r.connectorId);
  }

  async hasConnectorAccess(
    tenantId: string,
    connectorId: string,
    userId: string,
    roleIds: readonly string[],
  ): Promise<boolean> {
    const subjectConds = [
      and(
        eq(connectorGrants.subjectType, "user"),
        eq(connectorGrants.subjectId, userId),
      ),
    ];
    if (roleIds.length > 0) {
      subjectConds.push(
        and(
          eq(connectorGrants.subjectType, "role"),
          inArray(connectorGrants.subjectId, [...roleIds]),
        ),
      );
    }
    const [row] = await this.#db
      .select({ id: connectorGrants.id })
      .from(connectorGrants)
      .where(
        and(
          eq(connectorGrants.tenantId, tenantId),
          eq(connectorGrants.connectorId, connectorId),
          or(...subjectConds),
        ),
      )
      .limit(1);
    return Boolean(row);
  }

  async countPlaybookReferences(
    tenantId: string,
    connectorId: string,
  ): Promise<number> {
    const matchJson = JSON.stringify({
      dependencies: { connectors: [{ connectorId }] },
    });
    const [row] = await this.#db
      .select({ total: count() })
      .from(playbookVersions)
      .where(
        and(
          eq(playbookVersions.tenantId, tenantId),
          sql`${playbookVersions.design} @> ${matchJson}::jsonb`,
        ),
      );
    return Number(row?.total ?? 0);
  }

  async create(input: CreateConnectorInput): Promise<ConnectorRecord> {
    const [row] = await this.#db
      .insert(connectors)
      .values({
        tenantId: input.tenantId,
        code: input.code,
        name: input.name,
        description: input.description,
        icon: input.icon,
        type: input.type,
        status: "draft",
        draft: JSON.stringify(input.draft),
        createdBy: input.createdBy,
        updatedBy: input.createdBy,
      })
      .returning();
    if (!row) throw new Error("Failed to insert connector");
    return decodeConnectorRow(row);
  }

  async update(
    tenantId: string,
    id: string,
    patch: UpdateConnectorPatch,
  ): Promise<ConnectorRecord | null> {
    const [row] = await this.#db
      .update(connectors)
      .set({
        ...(patch.name !== undefined ? { name: patch.name } : {}),
        ...(patch.description !== undefined
          ? { description: patch.description }
          : {}),
        ...(patch.icon !== undefined ? { icon: patch.icon } : {}),
        ...(patch.status !== undefined ? { status: patch.status } : {}),
        ...(patch.draft !== undefined
          ? { draft: patch.draft ? JSON.stringify(patch.draft) : null }
          : {}),
        updatedBy: patch.updatedBy,
        updatedAt: new Date(),
      })
      .where(and(eq(connectors.tenantId, tenantId), eq(connectors.id, id)))
      .returning();
    return row ? decodeConnectorRow(row) : null;
  }

  async remove(tenantId: string, id: string): Promise<boolean> {
    const deleted = await this.#db
      .delete(connectors)
      .where(and(eq(connectors.tenantId, tenantId), eq(connectors.id, id)))
      .returning({ id: connectors.id });
    return deleted.length > 0;
  }

  async publish(input: {
    tenantId: string;
    connectorId: string;
    changelog: string;
    createdBy: string;
  }): Promise<{
    connector: ConnectorRecord;
    version: ConnectorVersionRecord;
  } | null> {
    return this.#db.transaction(async (tx) => {
      const [current] = await tx
        .select()
        .from(connectors)
        .where(
          and(
            eq(connectors.tenantId, input.tenantId),
            eq(connectors.id, input.connectorId),
          ),
        )
        .for("update")
        .limit(1);
      if (!current) return null;

      const parsedDraft = current.draft
        ? (JSON.parse(current.draft) as ConnectorDraft)
        : null;
      if (!parsedDraft) {
        return null;
      }

      const [maxRow] = await tx
        .select({
          maxVer: sql<number>`COALESCE(MAX(${connectorVersions.version}), 0)`,
        })
        .from(connectorVersions)
        .where(eq(connectorVersions.connectorId, input.connectorId));
      const nextVersion = Number(maxRow?.maxVer ?? 0) + 1;

      const [version] = await tx
        .insert(connectorVersions)
        .values({
          tenantId: input.tenantId,
          connectorId: input.connectorId,
          version: nextVersion,
          config: parsedDraft.config,
          schemas: parsedDraft.schemas,
          changelog: input.changelog.trim() || `发布 v${nextVersion}`,
          createdBy: input.createdBy,
        })
        .returning();
      if (!version) throw new Error("Failed to insert connector version");

      const nextStatus: ConnectorStatus =
        current.status === "draft" ? "enabled" : current.status;
      const [updated] = await tx
        .update(connectors)
        .set({
          activeVersionId: version.id,
          status: nextStatus,
          draft: null,
          updatedBy: input.createdBy,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(connectors.tenantId, input.tenantId),
            eq(connectors.id, input.connectorId),
          ),
        )
        .returning();
      if (!updated) throw new Error("Failed to update connector after publish");

      return {
        connector: decodeConnectorRow(updated),
        version,
      };
    });
  }

  async resetDraft(
    tenantId: string,
    connectorId: string,
    updatedBy: string,
  ): Promise<ConnectorRecord | null> {
    const [row] = await this.#db
      .update(connectors)
      .set({ draft: null, updatedBy, updatedAt: new Date() })
      .where(
        and(eq(connectors.tenantId, tenantId), eq(connectors.id, connectorId)),
      )
      .returning();
    return row ? decodeConnectorRow(row) : null;
  }

  async addGrant(input: {
    tenantId: string;
    connectorId: string;
    subjectType: ConnectorGrantSubjectType;
    subjectId: string;
    createdBy: string;
  }): Promise<ConnectorGrantRecord> {
    const [existing] = await this.#db
      .select()
      .from(connectorGrants)
      .where(
        and(
          eq(connectorGrants.connectorId, input.connectorId),
          eq(connectorGrants.subjectType, input.subjectType),
          eq(connectorGrants.subjectId, input.subjectId),
        ),
      )
      .limit(1);
    if (existing) return existing;

    const [row] = await this.#db
      .insert(connectorGrants)
      .values(input)
      .returning();
    if (!row) throw new Error("Failed to insert connector grant");
    return row;
  }

  async removeGrant(
    tenantId: string,
    connectorId: string,
    subjectType: ConnectorGrantSubjectType,
    subjectId: string,
  ): Promise<boolean> {
    const deleted = await this.#db
      .delete(connectorGrants)
      .where(
        and(
          eq(connectorGrants.tenantId, tenantId),
          eq(connectorGrants.connectorId, connectorId),
          eq(connectorGrants.subjectType, subjectType),
          eq(connectorGrants.subjectId, subjectId),
        ),
      )
      .returning({ id: connectorGrants.id });
    return deleted.length > 0;
  }
}
