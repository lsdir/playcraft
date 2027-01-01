import type {
  PaginatedResult,
  PlaybookDesign,
  PlaybookDevelop,
  PlaybookIcon,
  PlaybookStagesMap,
  PlaybookStatus,
  PlaybookTest,
  PlaybookVersionStatus,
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
import { playbookVersions, playbooks } from "../db/schema.ts";

function decodeVersionRow(
  row: typeof playbookVersions.$inferSelect,
): PlaybookVersionRecord {
  const design: PlaybookDesign = {
    inputSchema: row.design?.inputSchema ?? {
      type: "object",
      properties: {},
    },
    outputSchema: row.design?.outputSchema ?? {
      type: "object",
      properties: {},
    },
    dependencies: {
      connectors: row.design?.dependencies?.connectors ?? [],
      playbooks: row.design?.dependencies?.playbooks ?? [],
      models: row.design?.dependencies?.models ?? [],
    },
    ...(row.design?.diagram !== undefined
      ? { diagram: row.design.diagram }
      : {}),
  };
  const develop: PlaybookDevelop = {
    code: row.develop?.code ?? "",
  };
  const test: PlaybookTest = row.test
    ? (JSON.parse(row.test) as PlaybookTest)
    : { cases: [], report: null };

  return {
    id: row.id,
    tenantId: row.tenantId,
    playbookId: row.playbookId,
    status: row.status as PlaybookVersionStatus,
    version: row.version,
    requirements: row.requirements,
    design,
    develop,
    test: {
      cases: Array.isArray(test.cases) ? test.cases : [],
      report: test.report ?? null,
    },
    stages: row.stages,
    changelog: row.changelog,
    createdBy: row.createdBy,
    updatedBy: row.updatedBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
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
  status: PlaybookVersionStatus;
  version: number | null;
  requirements: string;
  design: PlaybookDesign;
  develop: PlaybookDevelop;
  test: PlaybookTest;
  stages: PlaybookStagesMap;
  changelog: string;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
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
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface PlaybookListRow {
  playbook: PlaybookRecord;
  activeVersion: { id: string; version: number } | null;
  draftVersion: PlaybookVersionRecord | null;
}

export interface CreatePlaybookDraftContent {
  readonly requirements: string;
  readonly design: PlaybookDesign;
  readonly develop: PlaybookDevelop;
  readonly test: PlaybookTest;
  readonly stages: PlaybookStagesMap;
}

export interface CreatePlaybookRecordInput {
  readonly tenantId: string;
  readonly code: string;
  readonly name: string;
  readonly description: string;
  readonly icon: PlaybookIcon | null;
  readonly initialDraft: CreatePlaybookDraftContent;
  readonly createdBy: string;
}

export interface UpdatePlaybookMetaPatch {
  readonly name?: string;
  readonly description?: string;
  readonly icon?: PlaybookIcon | null;
  readonly updatedBy: string;
}

export interface UpsertPlaybookDraftInput {
  readonly requirements: string;
  readonly design: PlaybookDesign;
  readonly develop: PlaybookDevelop;
  readonly test: PlaybookTest;
  readonly stages: PlaybookStagesMap;
  readonly updatedBy: string;
}

export interface PublishPlaybookRecordInput {
  readonly tenantId: string;
  readonly playbookId: string;
  readonly changelog: string;
  readonly stages: PlaybookStagesMap;
  readonly publishedBy: string;
}

export function stripDesignDependencyDisplayMeta(
  design: PlaybookDesign,
): PlaybookDesign {
  return {
    inputSchema: design.inputSchema,
    outputSchema: design.outputSchema,
    ...(design.diagram !== undefined ? { diagram: design.diagram } : {}),
    dependencies: {
      connectors: (design.dependencies?.connectors ?? []).map((c) => ({
        alias: c.alias,
        connectorId: c.connectorId,
        connectorVersionId: c.connectorVersionId,
      })),
      playbooks: (design.dependencies?.playbooks ?? []).map((p) => ({
        alias: p.alias,
        playbookId: p.playbookId,
        playbookVersionId: p.playbookVersionId,
      })),
      models: (design.dependencies?.models ?? []).map((m) => ({
        alias: m.alias,
        providerId: m.providerId,
        modelId: m.modelId,
      })),
    },
  };
}

export interface PlaybookRepository {
  listPage(
    filter: PlaybookListFilter,
  ): Promise<PaginatedResult<PlaybookListRow>>;
  findById(tenantId: string, id: string): Promise<PlaybookRecord | null>;
  findByCode(tenantId: string, code: string): Promise<PlaybookRecord | null>;
  findDraftVersion(
    tenantId: string,
    playbookId: string,
  ): Promise<PlaybookVersionRecord | null>;
  listPublishedVersions(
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
  create(input: CreatePlaybookRecordInput): Promise<{
    playbook: PlaybookRecord;
    draft: PlaybookVersionRecord;
  }>;
  updateMeta(
    tenantId: string,
    id: string,
    patch: UpdatePlaybookMetaPatch,
  ): Promise<PlaybookRecord | null>;
  upsertDraft(
    tenantId: string,
    playbookId: string,
    input: UpsertPlaybookDraftInput,
  ): Promise<PlaybookVersionRecord | null>;
  deleteDraft(tenantId: string, playbookId: string): Promise<boolean>;
  publishDraft(input: PublishPlaybookRecordInput): Promise<{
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
  ): Promise<PlaybookVersionRecord | null>;
  updateStatus(
    tenantId: string,
    playbookId: string,
    status: Extract<PlaybookStatus, "published" | "disabled">,
    updatedBy: string,
  ): Promise<PlaybookRecord | null>;
  delete(tenantId: string, id: string): Promise<boolean>;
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

    const playbookIds = rows.map((r) => r.playbook.id);
    const draftMap = new Map<string, PlaybookVersionRecord>();
    if (playbookIds.length > 0) {
      const draftRows = await this.#db
        .select()
        .from(playbookVersions)
        .where(
          and(
            eq(playbookVersions.tenantId, filter.tenantId),
            eq(playbookVersions.status, "draft"),
            inArray(playbookVersions.playbookId, playbookIds),
          ),
        );
      for (const draftRow of draftRows) {
        draftMap.set(draftRow.playbookId, decodeVersionRow(draftRow));
      }
    }

    return {
      items: rows.map((row) => ({
        playbook: row.playbook,
        activeVersion:
          row.activeVersionId && row.activeVersionNumber !== null
            ? { id: row.activeVersionId, version: row.activeVersionNumber }
            : null,
        draftVersion: draftMap.get(row.playbook.id) ?? null,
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
    return row ?? null;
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
    return row ?? null;
  }

  async findDraftVersion(
    tenantId: string,
    playbookId: string,
  ): Promise<PlaybookVersionRecord | null> {
    const [row] = await this.#db
      .select()
      .from(playbookVersions)
      .where(
        and(
          eq(playbookVersions.tenantId, tenantId),
          eq(playbookVersions.playbookId, playbookId),
          eq(playbookVersions.status, "draft"),
        ),
      )
      .limit(1);
    return row ? decodeVersionRow(row) : null;
  }

  async listPublishedVersions(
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
          eq(playbookVersions.status, "published"),
        ),
      )
      .orderBy(desc(playbookVersions.version));
    return rows.map(decodeVersionRow);
  }

  async findActiveVersion(
    tenantId: string,
    playbookId: string,
  ): Promise<PlaybookVersionRecord | null> {
    const [row] = await this.#db
      .select({ version: playbookVersions })
      .from(playbooks)
      .innerJoin(
        playbookVersions,
        eq(playbookVersions.id, playbooks.activeVersionId),
      )
      .where(
        and(eq(playbooks.tenantId, tenantId), eq(playbooks.id, playbookId)),
      )
      .limit(1);
    return row ? decodeVersionRow(row.version) : null;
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
  ): Promise<
    Array<{
      playbookVersionId: string;
      playbookId: string;
      playbookCode: string;
      playbookName: string;
      playbookVersion: number;
    }>
  > {
    if (versionIds.length === 0) return [];
    const rows = await this.#db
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
    return rows
      .filter((r) => r.playbookVersion !== null)
      .map((r) => ({
        ...r,
        playbookVersion: r.playbookVersion ?? 0,
      }));
  }

  async create(input: CreatePlaybookRecordInput): Promise<{
    playbook: PlaybookRecord;
    draft: PlaybookVersionRecord;
  }> {
    return this.#db.transaction(async (tx) => {
      const [playbook] = await tx
        .insert(playbooks)
        .values({
          tenantId: input.tenantId,
          code: input.code,
          name: input.name,
          description: input.description,
          icon: input.icon,
          status: "draft",
          activeVersionId: null,
          createdBy: input.createdBy,
          updatedBy: input.createdBy,
        })
        .returning();
      if (!playbook) throw new Error("Failed to insert playbook");

      const [draft] = await tx
        .insert(playbookVersions)
        .values({
          tenantId: input.tenantId,
          playbookId: playbook.id,
          status: "draft",
          version: null,
          requirements: input.initialDraft.requirements,
          design: input.initialDraft.design,
          develop: input.initialDraft.develop,
          test: JSON.stringify(input.initialDraft.test),
          stages: input.initialDraft.stages,
          changelog: "",
          createdBy: input.createdBy,
          updatedBy: input.createdBy,
        })
        .returning();
      if (!draft) throw new Error("Failed to insert initial playbook draft");

      return { playbook, draft: decodeVersionRow(draft) };
    });
  }

  async updateMeta(
    tenantId: string,
    id: string,
    patch: UpdatePlaybookMetaPatch,
  ): Promise<PlaybookRecord | null> {
    const [updated] = await this.#db
      .update(playbooks)
      .set({
        ...(patch.name !== undefined ? { name: patch.name } : {}),
        ...(patch.description !== undefined
          ? { description: patch.description }
          : {}),
        ...(patch.icon !== undefined ? { icon: patch.icon } : {}),
        updatedBy: patch.updatedBy,
        updatedAt: new Date(),
      })
      .where(and(eq(playbooks.tenantId, tenantId), eq(playbooks.id, id)))
      .returning();
    return updated ?? null;
  }

  async upsertDraft(
    tenantId: string,
    playbookId: string,
    input: UpsertPlaybookDraftInput,
  ): Promise<PlaybookVersionRecord | null> {
    return this.#db.transaction(async (tx) => {
      const [playbook] = await tx
        .select()
        .from(playbooks)
        .where(
          and(eq(playbooks.tenantId, tenantId), eq(playbooks.id, playbookId)),
        )
        .limit(1);
      if (!playbook) return null;

      const now = new Date();
      const [existingDraft] = await tx
        .select({ id: playbookVersions.id })
        .from(playbookVersions)
        .where(
          and(
            eq(playbookVersions.tenantId, tenantId),
            eq(playbookVersions.playbookId, playbookId),
            eq(playbookVersions.status, "draft"),
          ),
        )
        .limit(1);

      let saved: typeof playbookVersions.$inferSelect | undefined;
      if (existingDraft) {
        [saved] = await tx
          .update(playbookVersions)
          .set({
            requirements: input.requirements,
            design: input.design,
            develop: input.develop,
            test: JSON.stringify(input.test),
            stages: input.stages,
            updatedBy: input.updatedBy,
            updatedAt: now,
          })
          .where(eq(playbookVersions.id, existingDraft.id))
          .returning();
      } else {
        [saved] = await tx
          .insert(playbookVersions)
          .values({
            tenantId,
            playbookId,
            status: "draft",
            version: null,
            requirements: input.requirements,
            design: input.design,
            develop: input.develop,
            test: JSON.stringify(input.test),
            stages: input.stages,
            changelog: "",
            createdBy: input.updatedBy,
            updatedBy: input.updatedBy,
            createdAt: now,
            updatedAt: now,
          })
          .returning();
      }

      await tx
        .update(playbooks)
        .set({ updatedBy: input.updatedBy, updatedAt: now })
        .where(eq(playbooks.id, playbookId));

      return saved ? decodeVersionRow(saved) : null;
    });
  }

  async deleteDraft(tenantId: string, playbookId: string): Promise<boolean> {
    const deleted = await this.#db
      .delete(playbookVersions)
      .where(
        and(
          eq(playbookVersions.tenantId, tenantId),
          eq(playbookVersions.playbookId, playbookId),
          eq(playbookVersions.status, "draft"),
        ),
      )
      .returning({ id: playbookVersions.id });
    return deleted.length > 0;
  }

  async publishDraft(input: PublishPlaybookRecordInput): Promise<{
    playbook: PlaybookRecord;
    version: PlaybookVersionRecord;
  } | null> {
    return this.#db.transaction(async (tx) => {
      const [current] = await tx
        .select()
        .from(playbooks)
        .where(
          and(
            eq(playbooks.tenantId, input.tenantId),
            eq(playbooks.id, input.playbookId),
          ),
        )
        .limit(1);
      if (!current) return null;

      const [draftRow] = await tx
        .select()
        .from(playbookVersions)
        .where(
          and(
            eq(playbookVersions.tenantId, input.tenantId),
            eq(playbookVersions.playbookId, input.playbookId),
            eq(playbookVersions.status, "draft"),
          ),
        )
        .limit(1);
      if (!draftRow) return null;

      const [maxRow] = await tx
        .select({
          maxVersion: sql<number>`coalesce(max(${playbookVersions.version}), 0)`,
        })
        .from(playbookVersions)
        .where(
          and(
            eq(playbookVersions.tenantId, input.tenantId),
            eq(playbookVersions.playbookId, input.playbookId),
            eq(playbookVersions.status, "published"),
          ),
        );
      const nextVersion = Number(maxRow?.maxVersion ?? 0) + 1;
      const now = new Date();

      const [publishedRow] = await tx
        .update(playbookVersions)
        .set({
          status: "published",
          version: nextVersion,
          design: stripDesignDependencyDisplayMeta(draftRow.design),
          stages: input.stages,
          changelog: input.changelog,
          updatedBy: input.publishedBy,
          updatedAt: now,
        })
        .where(eq(playbookVersions.id, draftRow.id))
        .returning();
      if (!publishedRow) return null;

      const [updatedPlaybook] = await tx
        .update(playbooks)
        .set({
          status: current.status === "disabled" ? "disabled" : "published",
          activeVersionId: publishedRow.id,
          updatedBy: input.publishedBy,
          updatedAt: now,
        })
        .where(eq(playbooks.id, current.id))
        .returning();
      if (!updatedPlaybook) return null;

      return {
        playbook: updatedPlaybook,
        version: decodeVersionRow(publishedRow),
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
      const [target] = await tx
        .select()
        .from(playbookVersions)
        .where(
          and(
            eq(playbookVersions.tenantId, tenantId),
            eq(playbookVersions.playbookId, playbookId),
            eq(playbookVersions.id, versionId),
            eq(playbookVersions.status, "published"),
          ),
        )
        .limit(1);
      if (!target) return null;

      const [updated] = await tx
        .update(playbooks)
        .set({
          activeVersionId: target.id,
          updatedBy,
          updatedAt: new Date(),
        })
        .where(
          and(eq(playbooks.tenantId, tenantId), eq(playbooks.id, playbookId)),
        )
        .returning();
      return updated ?? null;
    });
  }

  async restoreVersionToDraft(
    tenantId: string,
    playbookId: string,
    versionId: string,
    updatedBy: string,
  ): Promise<PlaybookVersionRecord | null> {
    const target = await this.findVersionById(tenantId, playbookId, versionId);
    if (!target || target.status !== "published") return null;

    return this.upsertDraft(tenantId, playbookId, {
      requirements: target.requirements,
      design: target.design,
      develop: target.develop,
      test: target.test,
      stages: target.stages,
      updatedBy,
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
    return updated ?? null;
  }

  async delete(tenantId: string, id: string): Promise<boolean> {
    const deleted = await this.#db
      .delete(playbooks)
      .where(and(eq(playbooks.tenantId, tenantId), eq(playbooks.id, id)))
      .returning({ id: playbooks.id });
    return deleted.length > 0;
  }
}
