import type {
  ModelRef,
  PaginatedResult,
  PlaybookAiMessageMetadata,
  PlaybookAiRole,
  PlaybookAiScope,
  PlaybookDraft,
  PlaybookIcon,
  PlaybookSchemas,
  PlaybookStatus,
  PlaybookTestCase,
  PlaybookVersionDependencies,
} from "@pc/shared";
import {
  type SQL,
  and,
  count,
  desc,
  eq,
  ilike,
  inArray,
  or,
  sql,
} from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { escapeLike } from "../db/query.ts";
import {
  playbookAiMessages,
  playbookAiSummaries,
  playbookVersions,
  playbooks,
} from "../db/schema.ts";
function decodePlaybookRow(row: typeof playbooks.$inferSelect): PlaybookRecord {
  return {
    ...row,
    draft: row.draft ? (JSON.parse(row.draft) as PlaybookDraft) : null,
  };
}

function decodeVersionRow(
  row: typeof playbookVersions.$inferSelect,
): PlaybookVersionRecord {
  return {
    ...row,
    testCases: row.testCases
      ? (JSON.parse(row.testCases) as PlaybookTestCase[])
      : [],
    dependencies: row.dependencies ?? {
      connectors: [],
      playbooks: [],
      models: [],
    },
  };
}

export interface PlaybookListFilter {
  readonly tenantId: string;
  readonly page: number;
  readonly pageSize: number;
  readonly keyword?: string;
  readonly status?: PlaybookStatus;
}

export interface PlaybookVersionRecord {
  id: string;
  tenantId: string;
  playbookId: string;
  version: number;
  sop: string;
  schemas: PlaybookSchemas;
  testCases: PlaybookTestCase[];
  sourceCode: string;
  dependencies: PlaybookVersionDependencies;
  generateModel: ModelRef | null;
  changelog: string;
  createdBy: string;
  createdAt: Date;
}

export interface PlaybookRecord {
  id: string;
  tenantId: string;
  code: string;
  name: string;
  description: string;
  icon: PlaybookIcon | null;
  status: PlaybookStatus;
  activeVersionId: string | null;
  draft: PlaybookDraft | null;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface PlaybookListRow {
  playbook: PlaybookRecord;
  activeVersion: { id: string; version: number } | null;
}

export interface CreatePlaybookRecordInput {
  readonly tenantId: string;
  readonly code: string;
  readonly name: string;
  readonly description: string;
  readonly icon: PlaybookIcon | null;
  readonly draft: PlaybookDraft;
  readonly createdBy: string;
}

export interface UpdatePlaybookDraftRecordPatch {
  readonly name?: string;
  readonly description?: string;
  readonly icon?: PlaybookIcon | null;
  readonly draft?: PlaybookDraft | null;
  readonly updatedBy: string;
}

export interface PlaybookAiMessageRecord {
  id: string;
  tenantId: string;
  playbookId: string;
  scope: PlaybookAiScope;
  role: PlaybookAiRole;
  content: string;
  metadata: PlaybookAiMessageMetadata | null;
  createdBy: string;
  createdAt: Date;
}

export interface AppendPlaybookAiMessageInput {
  readonly tenantId: string;
  readonly playbookId: string;
  readonly scope: PlaybookAiScope;
  readonly role: PlaybookAiRole;
  readonly content: string;
  readonly metadata?: PlaybookAiMessageMetadata | null;
  readonly createdBy: string;
}

export interface PlaybookAiSummaryRecord {
  tenantId: string;
  playbookId: string;
  scope: PlaybookAiScope;
  summary: string;
  coveredUntilId: string;
  updatedAt: Date;
}

export interface UpsertPlaybookAiSummaryInput {
  readonly tenantId: string;
  readonly playbookId: string;
  readonly scope: PlaybookAiScope;
  readonly summary: string;
  readonly coveredUntilId: string;
}

export interface PublishPlaybookRecordInput {
  readonly tenantId: string;
  readonly playbookId: string;
  readonly changelog: string;
  readonly createdBy: string;
}

export interface PlaybookRepository {
  listPage(
    filter: PlaybookListFilter,
  ): Promise<PaginatedResult<PlaybookListRow>>;
  findById(tenantId: string, id: string): Promise<PlaybookRecord | null>;
  findByCode(tenantId: string, code: string): Promise<PlaybookRecord | null>;
  listVersions(
    tenantId: string,
    playbookId: string,
  ): Promise<PlaybookVersionRecord[]>;
  findActiveVersion(
    tenantId: string,
    playbookId: string,
  ): Promise<PlaybookVersionRecord | null>;
  findVersionById(
    tenantId: string,
    playbookId: string,
    versionId: string,
  ): Promise<PlaybookVersionRecord | null>;
  listBindingMetaByVersionIds(
    tenantId: string,
    versionIds: readonly string[],
  ): Promise<
    Array<{
      playbookVersionId: string;
      playbookId: string;
      playbookCode: string;
      playbookName: string;
      playbookVersion: number;
    }>
  >;
  create(input: CreatePlaybookRecordInput): Promise<PlaybookRecord>;
  updateDraft(
    tenantId: string,
    id: string,
    patch: UpdatePlaybookDraftRecordPatch,
  ): Promise<PlaybookRecord | null>;
  publishVersion(input: PublishPlaybookRecordInput): Promise<{
    playbook: PlaybookRecord;
    version: PlaybookVersionRecord;
  } | null>;
  rollbackVersion(
    tenantId: string,
    playbookId: string,
    versionId: string,
    updatedBy: string,
  ): Promise<PlaybookRecord | null>;
  restoreVersionToDraft(
    tenantId: string,
    playbookId: string,
    versionId: string,
    updatedBy: string,
  ): Promise<PlaybookRecord | null>;
  updateStatus(
    tenantId: string,
    playbookId: string,
    status: Extract<PlaybookStatus, "published" | "disabled">,
    updatedBy: string,
  ): Promise<PlaybookRecord | null>;
  delete(tenantId: string, id: string): Promise<boolean>;
  listAiMessages(
    tenantId: string,
    playbookId: string,
    scope: PlaybookAiScope,
    limit?: number,
  ): Promise<PlaybookAiMessageRecord[]>;
  appendAiMessage(
    input: AppendPlaybookAiMessageInput,
  ): Promise<PlaybookAiMessageRecord>;
  clearAiMessages(
    tenantId: string,
    playbookId: string,
    scope: PlaybookAiScope,
  ): Promise<number>;
  getAiSummary(
    tenantId: string,
    playbookId: string,
    scope: PlaybookAiScope,
  ): Promise<PlaybookAiSummaryRecord | null>;
  upsertAiSummary(
    input: UpsertPlaybookAiSummaryInput,
  ): Promise<PlaybookAiSummaryRecord>;
}

export class PgPlaybookRepository implements PlaybookRepository {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  async listPage(
    filter: PlaybookListFilter,
  ): Promise<PaginatedResult<PlaybookListRow>> {
    const conditions: SQL[] = [eq(playbooks.tenantId, filter.tenantId)];
    if (filter.status) {
      conditions.push(eq(playbooks.status, filter.status));
    }
    if (filter.keyword?.trim()) {
      const pattern = `%${escapeLike(filter.keyword.trim())}%`;
      const keywordCond = or(
        ilike(playbooks.code, pattern),
        ilike(playbooks.name, pattern),
        ilike(playbooks.description, pattern),
      );
      if (keywordCond) {
        conditions.push(keywordCond);
      }
    }

    const where = and(...conditions);
    const offset = (filter.page - 1) * filter.pageSize;

    const [totalRow] = await this.#db
      .select({ total: count() })
      .from(playbooks)
      .where(where);

    const rows = await this.#db
      .select({
        playbook: playbooks,
        activeVersionId: playbookVersions.id,
        activeVersionNumber: playbookVersions.version,
      })
      .from(playbooks)
      .leftJoin(
        playbookVersions,
        eq(playbookVersions.id, playbooks.activeVersionId),
      )
      .where(where)
      .orderBy(desc(playbooks.updatedAt), desc(playbooks.id))
      .limit(filter.pageSize)
      .offset(offset);

    return {
      items: rows.map((row) => ({
        playbook: decodePlaybookRow(row.playbook),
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

  async findById(tenantId: string, id: string): Promise<PlaybookRecord | null> {
    const [row] = await this.#db
      .select()
      .from(playbooks)
      .where(and(eq(playbooks.tenantId, tenantId), eq(playbooks.id, id)))
      .limit(1);
    return row ? decodePlaybookRow(row) : null;
  }

  async findByCode(
    tenantId: string,
    code: string,
  ): Promise<PlaybookRecord | null> {
    const [row] = await this.#db
      .select()
      .from(playbooks)
      .where(and(eq(playbooks.tenantId, tenantId), eq(playbooks.code, code)))
      .limit(1);
    return row ? decodePlaybookRow(row) : null;
  }

  async listVersions(
    tenantId: string,
    playbookId: string,
  ): Promise<PlaybookVersionRecord[]> {
    const rows = await this.#db
      .select()
      .from(playbookVersions)
      .where(
        and(
          eq(playbookVersions.tenantId, tenantId),
          eq(playbookVersions.playbookId, playbookId),
        ),
      )
      .orderBy(desc(playbookVersions.version));
    return rows.map(decodeVersionRow);
  }

  async findActiveVersion(
    tenantId: string,
    playbookId: string,
  ): Promise<PlaybookVersionRecord | null> {
    const [pb] = await this.#db
      .select({ activeVersionId: playbooks.activeVersionId })
      .from(playbooks)
      .where(
        and(eq(playbooks.tenantId, tenantId), eq(playbooks.id, playbookId)),
      )
      .limit(1);
    if (!pb?.activeVersionId) return null;
    const [row] = await this.#db
      .select()
      .from(playbookVersions)
      .where(
        and(
          eq(playbookVersions.tenantId, tenantId),
          eq(playbookVersions.id, pb.activeVersionId),
        ),
      )
      .limit(1);
    return row ? decodeVersionRow(row) : null;
  }

  async findVersionById(
    tenantId: string,
    playbookId: string,
    versionId: string,
  ): Promise<PlaybookVersionRecord | null> {
    const [row] = await this.#db
      .select()
      .from(playbookVersions)
      .where(
        and(
          eq(playbookVersions.tenantId, tenantId),
          eq(playbookVersions.playbookId, playbookId),
          eq(playbookVersions.id, versionId),
        ),
      )
      .limit(1);
    return row ? decodeVersionRow(row) : null;
  }

  async listBindingMetaByVersionIds(
    tenantId: string,
    versionIds: readonly string[],
  ) {
    if (versionIds.length === 0) return [];
    return this.#db
      .select({
        playbookVersionId: playbookVersions.id,
        playbookId: playbooks.id,
        playbookCode: playbooks.code,
        playbookName: playbooks.name,
        playbookVersion: playbookVersions.version,
      })
      .from(playbookVersions)
      .innerJoin(playbooks, eq(playbooks.id, playbookVersions.playbookId))
      .where(
        and(
          eq(playbookVersions.tenantId, tenantId),
          inArray(playbookVersions.id, [...versionIds]),
        ),
      );
  }

  async create(input: CreatePlaybookRecordInput): Promise<PlaybookRecord> {
    const [row] = await this.#db
      .insert(playbooks)
      .values({
        tenantId: input.tenantId,
        code: input.code,
        name: input.name,
        description: input.description,
        icon: input.icon,
        status: "draft",
        draft: JSON.stringify(input.draft),
        createdBy: input.createdBy,
        updatedBy: input.createdBy,
      })
      .returning();
    if (!row) {
      throw new Error("Failed to insert playbook");
    }
    return decodePlaybookRow(row);
  }

  async updateDraft(
    tenantId: string,
    id: string,
    patch: UpdatePlaybookDraftRecordPatch,
  ): Promise<PlaybookRecord | null> {
    const [row] = await this.#db
      .update(playbooks)
      .set({
        ...(patch.name !== undefined ? { name: patch.name } : {}),
        ...(patch.description !== undefined
          ? { description: patch.description }
          : {}),
        ...(patch.icon !== undefined ? { icon: patch.icon } : {}),
        ...(patch.draft !== undefined
          ? { draft: patch.draft ? JSON.stringify(patch.draft) : null }
          : {}),
        updatedBy: patch.updatedBy,
        updatedAt: new Date(),
      })
      .where(and(eq(playbooks.tenantId, tenantId), eq(playbooks.id, id)))
      .returning();
    return row ? decodePlaybookRow(row) : null;
  }

  async publishVersion(input: PublishPlaybookRecordInput): Promise<{
    playbook: PlaybookRecord;
    version: PlaybookVersionRecord;
  } | null> {
    return this.#db.transaction(async (tx) => {
      // Lock the parent playbook row so concurrent publishes serialize version numbering
      const [current] = await tx
        .select()
        .from(playbooks)
        .where(
          and(
            eq(playbooks.tenantId, input.tenantId),
            eq(playbooks.id, input.playbookId),
          ),
        )
        .for("update")
        .limit(1);
      if (!current) return null;

      const [active] = current.activeVersionId
        ? await tx
            .select()
            .from(playbookVersions)
            .where(eq(playbookVersions.id, current.activeVersionId))
            .limit(1)
        : [];

      const parsedDraft = current.draft
        ? (JSON.parse(current.draft) as PlaybookDraft)
        : null;
      const parsedActiveTests = active?.testCases
        ? (JSON.parse(active.testCases) as PlaybookTestCase[])
        : [];
      const snapshot = parsedDraft ?? {
        sop: active?.sop ?? "",
        schemas: active?.schemas ?? {
          input: {
            type: "object",
            properties: {},
            additionalProperties: false,
          },
          output: {
            type: "object",
            properties: {},
            additionalProperties: false,
          },
        },
        testCases: parsedActiveTests,
        sourceCode: active?.sourceCode ?? "",
        generateModel: active?.generateModel ?? null,
        connectors: active?.dependencies?.connectors ?? [],
        playbooks: active?.dependencies?.playbooks ?? [],
        models: active?.dependencies?.models ?? [],
      };

      const [maxRow] = await tx
        .select({
          maxVer: sql<number>`COALESCE(MAX(${playbookVersions.version}), 0)`,
        })
        .from(playbookVersions)
        .where(eq(playbookVersions.playbookId, input.playbookId));

      const nextVersion = Number(maxRow?.maxVer ?? 0) + 1;
      const changelog = input.changelog.trim() || `发布 v${nextVersion}`;

      const [version] = await tx
        .insert(playbookVersions)
        .values({
          tenantId: input.tenantId,
          playbookId: input.playbookId,
          version: nextVersion,
          sop: snapshot.sop,
          schemas: snapshot.schemas,
          testCases: JSON.stringify(snapshot.testCases),
          sourceCode: snapshot.sourceCode,
          dependencies: {
            connectors: (snapshot.connectors ?? []).map((b) => ({
              alias: b.alias,
              connectorId: b.connectorId,
              connectorVersionId: b.connectorVersionId,
            })),
            playbooks: (snapshot.playbooks ?? []).map((b) => ({
              alias: b.alias,
              playbookId: b.playbookId,
              playbookVersionId: b.playbookVersionId,
            })),
            models: (snapshot.models ?? []).map((b) => ({
              alias: b.alias,
              providerId: b.providerId,
              modelId: b.modelId,
            })),
          },
          generateModel: snapshot.generateModel,
          changelog,
          createdBy: input.createdBy,
        })
        .returning();
      if (!version) {
        throw new Error("Failed to insert playbook version");
      }

      const [updated] = await tx
        .update(playbooks)
        .set({
          status: "published",
          activeVersionId: version.id,
          draft: null,
          updatedBy: input.createdBy,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(playbooks.tenantId, input.tenantId),
            eq(playbooks.id, input.playbookId),
          ),
        )
        .returning();
      if (!updated) {
        throw new Error("Failed to update playbook status after publish");
      }

      return {
        playbook: decodePlaybookRow(updated),
        version: decodeVersionRow(version),
      };
    });
  }

  async rollbackVersion(
    tenantId: string,
    playbookId: string,
    versionId: string,
    updatedBy: string,
  ): Promise<PlaybookRecord | null> {
    return this.#db.transaction(async (tx) => {
      const [current] = await tx
        .select()
        .from(playbooks)
        .where(
          and(eq(playbooks.tenantId, tenantId), eq(playbooks.id, playbookId)),
        )
        .for("update")
        .limit(1);
      if (!current) return null;

      const [target] = await tx
        .select()
        .from(playbookVersions)
        .where(
          and(
            eq(playbookVersions.tenantId, tenantId),
            eq(playbookVersions.playbookId, playbookId),
            eq(playbookVersions.id, versionId),
          ),
        )
        .limit(1);
      if (!target) return null;

      const [updated] = await tx
        .update(playbooks)
        .set({
          status: "published",
          activeVersionId: target.id,
          updatedBy,
          updatedAt: new Date(),
        })
        .where(
          and(eq(playbooks.tenantId, tenantId), eq(playbooks.id, playbookId)),
        )
        .returning();
      return updated ? decodePlaybookRow(updated) : null;
    });
  }

  async restoreVersionToDraft(
    tenantId: string,
    playbookId: string,
    versionId: string,
    updatedBy: string,
  ): Promise<PlaybookRecord | null> {
    return this.#db.transaction(async (tx) => {
      const [current] = await tx
        .select()
        .from(playbooks)
        .where(
          and(eq(playbooks.tenantId, tenantId), eq(playbooks.id, playbookId)),
        )
        .for("update")
        .limit(1);
      if (!current) return null;

      const [target] = await tx
        .select()
        .from(playbookVersions)
        .where(
          and(
            eq(playbookVersions.tenantId, tenantId),
            eq(playbookVersions.playbookId, playbookId),
            eq(playbookVersions.id, versionId),
          ),
        )
        .limit(1);
      if (!target) return null;

      // Resetting to the active version simply clears draft; restoring an older version loads it into draft
      const nextDraft: PlaybookDraft | null =
        target.id === current.activeVersionId
          ? null
          : {
              sop: target.sop,
              schemas: target.schemas,
              testCases: target.testCases
                ? (JSON.parse(target.testCases) as PlaybookTestCase[])
                : [],
              sourceCode: target.sourceCode,
              generateModel: target.generateModel,
              connectors: target.dependencies?.connectors ?? [],
              playbooks: target.dependencies?.playbooks ?? [],
              models: target.dependencies?.models ?? [],
            };

      const [updated] = await tx
        .update(playbooks)
        .set({
          draft: nextDraft ? JSON.stringify(nextDraft) : null,
          updatedBy,
          updatedAt: new Date(),
        })
        .where(
          and(eq(playbooks.tenantId, tenantId), eq(playbooks.id, playbookId)),
        )
        .returning();
      return updated ? decodePlaybookRow(updated) : null;
    });
  }

  async updateStatus(
    tenantId: string,
    playbookId: string,
    status: Extract<PlaybookStatus, "published" | "disabled">,
    updatedBy: string,
  ): Promise<PlaybookRecord | null> {
    const [updated] = await this.#db
      .update(playbooks)
      .set({
        status,
        updatedBy,
        updatedAt: new Date(),
      })
      .where(
        and(eq(playbooks.tenantId, tenantId), eq(playbooks.id, playbookId)),
      )
      .returning();
    return updated ? decodePlaybookRow(updated) : null;
  }

  async delete(tenantId: string, id: string): Promise<boolean> {
    const deleted = await this.#db
      .delete(playbooks)
      .where(and(eq(playbooks.tenantId, tenantId), eq(playbooks.id, id)))
      .returning({ id: playbooks.id });
    return deleted.length > 0;
  }

  async listAiMessages(
    tenantId: string,
    playbookId: string,
    scope: PlaybookAiScope,
    limit = 50,
  ): Promise<PlaybookAiMessageRecord[]> {
    const safeLimit = Math.max(1, Math.min(200, Math.trunc(limit)));
    // Fetch the most recent N rows then return them in chronological order
    const rows = await this.#db
      .select()
      .from(playbookAiMessages)
      .where(
        and(
          eq(playbookAiMessages.tenantId, tenantId),
          eq(playbookAiMessages.playbookId, playbookId),
          eq(playbookAiMessages.scope, scope),
        ),
      )
      .orderBy(desc(playbookAiMessages.createdAt), desc(playbookAiMessages.id))
      .limit(safeLimit);

    return rows.reverse().map((row) => ({
      id: row.id,
      tenantId: row.tenantId,
      playbookId: row.playbookId,
      scope: row.scope as PlaybookAiScope,
      role: row.role as PlaybookAiRole,
      content: row.content,
      metadata: row.metadata ?? null,
      createdBy: row.createdBy,
      createdAt: row.createdAt,
    }));
  }

  async appendAiMessage(
    input: AppendPlaybookAiMessageInput,
  ): Promise<PlaybookAiMessageRecord> {
    const [row] = await this.#db
      .insert(playbookAiMessages)
      .values({
        tenantId: input.tenantId,
        playbookId: input.playbookId,
        scope: input.scope,
        role: input.role,
        content: input.content,
        metadata: input.metadata ?? null,
        createdBy: input.createdBy,
      })
      .returning();
    if (!row) {
      throw new Error("Failed to insert playbook AI message");
    }
    return {
      id: row.id,
      tenantId: row.tenantId,
      playbookId: row.playbookId,
      scope: row.scope as PlaybookAiScope,
      role: row.role as PlaybookAiRole,
      content: row.content,
      metadata: row.metadata ?? null,
      createdBy: row.createdBy,
      createdAt: row.createdAt,
    };
  }

  async clearAiMessages(
    tenantId: string,
    playbookId: string,
    scope: PlaybookAiScope,
  ): Promise<number> {
    return this.#db.transaction(async (tx) => {
      const deleted = await tx
        .delete(playbookAiMessages)
        .where(
          and(
            eq(playbookAiMessages.tenantId, tenantId),
            eq(playbookAiMessages.playbookId, playbookId),
            eq(playbookAiMessages.scope, scope),
          ),
        )
        .returning({ id: playbookAiMessages.id });
      await tx
        .delete(playbookAiSummaries)
        .where(
          and(
            eq(playbookAiSummaries.tenantId, tenantId),
            eq(playbookAiSummaries.playbookId, playbookId),
            eq(playbookAiSummaries.scope, scope),
          ),
        );
      return deleted.length;
    });
  }

  async getAiSummary(
    tenantId: string,
    playbookId: string,
    scope: PlaybookAiScope,
  ): Promise<PlaybookAiSummaryRecord | null> {
    const [row] = await this.#db
      .select()
      .from(playbookAiSummaries)
      .where(
        and(
          eq(playbookAiSummaries.tenantId, tenantId),
          eq(playbookAiSummaries.playbookId, playbookId),
          eq(playbookAiSummaries.scope, scope),
        ),
      )
      .limit(1);
    if (!row) return null;
    return {
      tenantId: row.tenantId,
      playbookId: row.playbookId,
      scope: row.scope as PlaybookAiScope,
      summary: row.summary,
      coveredUntilId: row.coveredUntilId,
      updatedAt: row.updatedAt,
    };
  }

  async upsertAiSummary(
    input: UpsertPlaybookAiSummaryInput,
  ): Promise<PlaybookAiSummaryRecord> {
    const now = new Date();
    const [row] = await this.#db
      .insert(playbookAiSummaries)
      .values({
        tenantId: input.tenantId,
        playbookId: input.playbookId,
        scope: input.scope,
        summary: input.summary,
        coveredUntilId: input.coveredUntilId,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [
          playbookAiSummaries.tenantId,
          playbookAiSummaries.playbookId,
          playbookAiSummaries.scope,
        ],
        set: {
          summary: input.summary,
          coveredUntilId: input.coveredUntilId,
          updatedAt: now,
        },
      })
      .returning();
    if (!row) {
      throw new Error("Failed to upsert playbook AI summary");
    }
    return {
      tenantId: row.tenantId,
      playbookId: row.playbookId,
      scope: row.scope as PlaybookAiScope,
      summary: row.summary,
      coveredUntilId: row.coveredUntilId,
      updatedAt: row.updatedAt,
    };
  }
}
