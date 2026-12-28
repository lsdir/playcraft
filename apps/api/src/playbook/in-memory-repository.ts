import { randomUUID } from "node:crypto";
import type {
  PaginatedResult,
  PlaybookAiScope,
  PlaybookDraft,
  PlaybookStatus,
} from "@pc/shared";
import type {
  AppendPlaybookAiMessageInput,
  CreatePlaybookRecordInput,
  PlaybookAiMessageRecord,
  PlaybookAiSummaryRecord,
  PlaybookListFilter,
  PlaybookListRow,
  PlaybookRecord,
  PlaybookRepository,
  PlaybookVersionRecord,
  PublishPlaybookRecordInput,
  UpdatePlaybookDraftRecordPatch,
  UpsertPlaybookAiSummaryInput,
} from "./repository.ts";

/** Test-only in-memory repository double. Never use in production. */
export class InMemoryPlaybookRepository implements PlaybookRepository {
  readonly #playbooks = new Map<string, PlaybookRecord>();
  readonly #versions = new Map<string, PlaybookVersionRecord>();
  readonly #aiMessages: PlaybookAiMessageRecord[] = [];
  readonly #aiSummaries = new Map<string, PlaybookAiSummaryRecord>();

  async listPage(
    filter: PlaybookListFilter,
  ): Promise<PaginatedResult<PlaybookListRow>> {
    const keyword = filter.keyword?.trim().toLowerCase() ?? "";
    const matched = [...this.#playbooks.values()]
      .filter((row) => {
        if (row.tenantId !== filter.tenantId) return false;
        if (filter.status && row.status !== filter.status) return false;
        if (
          keyword &&
          !row.code.toLowerCase().includes(keyword) &&
          !row.name.toLowerCase().includes(keyword) &&
          !row.description.toLowerCase().includes(keyword)
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());

    const start = (filter.page - 1) * filter.pageSize;
    return {
      items: matched.slice(start, start + filter.pageSize).map((pb) => {
        const active = pb.activeVersionId
          ? this.#versions.get(pb.activeVersionId)
          : undefined;
        return {
          playbook: structuredClone(pb),
          activeVersion: active
            ? { id: active.id, version: active.version }
            : null,
        };
      }),
      total: matched.length,
      page: filter.page,
      pageSize: filter.pageSize,
    };
  }

  async findById(tenantId: string, id: string): Promise<PlaybookRecord | null> {
    const row = this.#playbooks.get(id);
    if (!row || row.tenantId !== tenantId) return null;
    return structuredClone(row);
  }

  async findByCode(
    tenantId: string,
    code: string,
  ): Promise<PlaybookRecord | null> {
    for (const row of this.#playbooks.values()) {
      if (row.tenantId === tenantId && row.code === code) {
        return structuredClone(row);
      }
    }
    return null;
  }

  async listVersions(
    tenantId: string,
    playbookId: string,
  ): Promise<PlaybookVersionRecord[]> {
    return [...this.#versions.values()]
      .filter((v) => v.tenantId === tenantId && v.playbookId === playbookId)
      .sort((a, b) => b.version - a.version)
      .map((v) => structuredClone(v));
  }

  async findActiveVersion(
    tenantId: string,
    playbookId: string,
  ): Promise<PlaybookVersionRecord | null> {
    const pb = this.#playbooks.get(playbookId);
    if (!pb || pb.tenantId !== tenantId || !pb.activeVersionId) return null;
    const row = this.#versions.get(pb.activeVersionId);
    return row ? structuredClone(row) : null;
  }

  async findVersionById(
    tenantId: string,
    playbookId: string,
    versionId: string,
  ): Promise<PlaybookVersionRecord | null> {
    const row = this.#versions.get(versionId);
    if (!row || row.tenantId !== tenantId || row.playbookId !== playbookId) {
      return null;
    }
    return structuredClone(row);
  }

  async listBindingMetaByVersionIds(
    tenantId: string,
    versionIds: readonly string[],
  ) {
    const out: Array<{
      playbookVersionId: string;
      playbookId: string;
      playbookCode: string;
      playbookName: string;
      playbookVersion: number;
    }> = [];
    for (const versionId of versionIds) {
      const ver = this.#versions.get(versionId);
      if (!ver || ver.tenantId !== tenantId) continue;
      const pb = this.#playbooks.get(ver.playbookId);
      if (!pb || pb.tenantId !== tenantId) continue;
      out.push({
        playbookVersionId: ver.id,
        playbookId: pb.id,
        playbookCode: pb.code,
        playbookName: pb.name,
        playbookVersion: ver.version,
      });
    }
    return out;
  }

  async create(input: CreatePlaybookRecordInput): Promise<PlaybookRecord> {
    const now = new Date();
    const record: PlaybookRecord = {
      id: randomUUID(),
      tenantId: input.tenantId,
      code: input.code,
      name: input.name,
      description: input.description,
      icon: structuredClone(input.icon),
      status: "draft",
      activeVersionId: null,
      draft: structuredClone(input.draft),
      createdBy: input.createdBy,
      updatedBy: input.createdBy,
      createdAt: now,
      updatedAt: now,
    };
    this.#playbooks.set(record.id, record);
    return structuredClone(record);
  }

  async updateDraft(
    tenantId: string,
    id: string,
    patch: UpdatePlaybookDraftRecordPatch,
  ): Promise<PlaybookRecord | null> {
    const existing = this.#playbooks.get(id);
    if (!existing || existing.tenantId !== tenantId) return null;
    const updated: PlaybookRecord = {
      ...existing,
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.description !== undefined
        ? { description: patch.description }
        : {}),
      ...(patch.icon !== undefined
        ? { icon: structuredClone(patch.icon) }
        : {}),
      ...(patch.draft !== undefined
        ? { draft: patch.draft ? structuredClone(patch.draft) : null }
        : {}),
      updatedBy: patch.updatedBy,
      updatedAt: new Date(),
    };
    this.#playbooks.set(id, updated);
    return structuredClone(updated);
  }

  async publishVersion(input: PublishPlaybookRecordInput): Promise<{
    playbook: PlaybookRecord;
    version: PlaybookVersionRecord;
  } | null> {
    const existing = this.#playbooks.get(input.playbookId);
    if (!existing || existing.tenantId !== input.tenantId) return null;

    const versions = await this.listVersions(input.tenantId, input.playbookId);
    const active = existing.activeVersionId
      ? (this.#versions.get(existing.activeVersionId) ?? null)
      : null;
    const nextVersion =
      versions.reduce((max, v) => Math.max(max, v.version), 0) + 1;
    const now = new Date();

    const snapshot: PlaybookDraft = existing.draft
      ? structuredClone(existing.draft)
      : {
          sop: active?.sop ?? "",
          schemas: active
            ? structuredClone(active.schemas)
            : {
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
          testCases: active ? structuredClone(active.testCases) : [],
          sourceCode: active?.sourceCode ?? "",
          generateModel: active?.generateModel ?? null,
          connectors: active?.dependencies?.connectors
            ? structuredClone(active.dependencies.connectors)
            : [],
          playbooks: active?.dependencies?.playbooks
            ? structuredClone(active.dependencies.playbooks)
            : [],
          models: active?.dependencies?.models
            ? structuredClone(active.dependencies.models)
            : [],
        };

    const version: PlaybookVersionRecord = {
      id: randomUUID(),
      tenantId: input.tenantId,
      playbookId: input.playbookId,
      version: nextVersion,
      sop: snapshot.sop,
      schemas: snapshot.schemas,
      testCases: snapshot.testCases,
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
      changelog: input.changelog.trim() || `发布 v${nextVersion}`,
      createdBy: input.createdBy,
      createdAt: now,
    };
    this.#versions.set(version.id, version);

    const updated: PlaybookRecord = {
      ...existing,
      status: "published",
      activeVersionId: version.id,
      draft: null,
      updatedBy: input.createdBy,
      updatedAt: now,
    };
    this.#playbooks.set(existing.id, updated);
    return {
      playbook: structuredClone(updated),
      version: structuredClone(version),
    };
  }

  async rollbackVersion(
    tenantId: string,
    playbookId: string,
    versionId: string,
    updatedBy: string,
  ): Promise<PlaybookRecord | null> {
    const existing = this.#playbooks.get(playbookId);
    if (!existing || existing.tenantId !== tenantId) return null;
    const target = this.#versions.get(versionId);
    if (
      !target ||
      target.tenantId !== tenantId ||
      target.playbookId !== playbookId
    ) {
      return null;
    }

    const updated: PlaybookRecord = {
      ...existing,
      status: "published",
      activeVersionId: target.id,
      updatedBy,
      updatedAt: new Date(),
    };
    this.#playbooks.set(playbookId, updated);
    return structuredClone(updated);
  }

  async restoreVersionToDraft(
    tenantId: string,
    playbookId: string,
    versionId: string,
    updatedBy: string,
  ): Promise<PlaybookRecord | null> {
    const existing = this.#playbooks.get(playbookId);
    if (!existing || existing.tenantId !== tenantId) return null;
    const target = this.#versions.get(versionId);
    if (
      !target ||
      target.tenantId !== tenantId ||
      target.playbookId !== playbookId
    ) {
      return null;
    }

    const nextDraft: PlaybookDraft | null =
      target.id === existing.activeVersionId
        ? null
        : {
            sop: target.sop,
            schemas: structuredClone(target.schemas),
            testCases: structuredClone(target.testCases),
            sourceCode: target.sourceCode,
            generateModel: target.generateModel,
            connectors: target.dependencies?.connectors
              ? structuredClone(target.dependencies.connectors)
              : [],
            playbooks: target.dependencies?.playbooks
              ? structuredClone(target.dependencies.playbooks)
              : [],
            models: target.dependencies?.models
              ? structuredClone(target.dependencies.models)
              : [],
          };

    const updated: PlaybookRecord = {
      ...existing,
      draft: nextDraft,
      updatedBy,
      updatedAt: new Date(),
    };
    this.#playbooks.set(playbookId, updated);
    return structuredClone(updated);
  }

  async updateStatus(
    tenantId: string,
    playbookId: string,
    status: Extract<PlaybookStatus, "published" | "disabled">,
    updatedBy: string,
  ): Promise<PlaybookRecord | null> {
    const existing = this.#playbooks.get(playbookId);
    if (!existing || existing.tenantId !== tenantId) return null;
    const updated: PlaybookRecord = {
      ...existing,
      status,
      updatedBy,
      updatedAt: new Date(),
    };
    this.#playbooks.set(playbookId, updated);
    return structuredClone(updated);
  }

  async delete(tenantId: string, id: string): Promise<boolean> {
    const existing = this.#playbooks.get(id);
    if (!existing || existing.tenantId !== tenantId) return false;
    this.#playbooks.delete(id);
    for (const [vid, v] of this.#versions.entries()) {
      if (v.playbookId === id) {
        this.#versions.delete(vid);
      }
    }
    for (let i = this.#aiMessages.length - 1; i >= 0; i -= 1) {
      if (this.#aiMessages[i]?.playbookId === id) {
        this.#aiMessages.splice(i, 1);
      }
    }
    for (const [k, s] of this.#aiSummaries.entries()) {
      if (s.playbookId === id) {
        this.#aiSummaries.delete(k);
      }
    }
    return true;
  }

  async listAiMessages(
    tenantId: string,
    playbookId: string,
    scope: PlaybookAiScope,
    limit = 50,
  ): Promise<PlaybookAiMessageRecord[]> {
    const safeLimit = Math.max(1, Math.min(200, Math.trunc(limit)));
    return this.#aiMessages
      .filter(
        (m) =>
          m.tenantId === tenantId &&
          m.playbookId === playbookId &&
          m.scope === scope,
      )
      .slice(-safeLimit)
      .map((m) => structuredClone(m));
  }

  async appendAiMessage(
    input: AppendPlaybookAiMessageInput,
  ): Promise<PlaybookAiMessageRecord> {
    const record: PlaybookAiMessageRecord = {
      id: randomUUID(),
      tenantId: input.tenantId,
      playbookId: input.playbookId,
      scope: input.scope,
      role: input.role,
      content: input.content,
      metadata: input.metadata ? structuredClone(input.metadata) : null,
      createdBy: input.createdBy,
      createdAt: new Date(),
    };
    this.#aiMessages.push(record);
    return structuredClone(record);
  }

  async clearAiMessages(
    tenantId: string,
    playbookId: string,
    scope: PlaybookAiScope,
  ): Promise<number> {
    let removed = 0;
    for (let i = this.#aiMessages.length - 1; i >= 0; i -= 1) {
      const m = this.#aiMessages[i];
      if (
        m &&
        m.tenantId === tenantId &&
        m.playbookId === playbookId &&
        m.scope === scope
      ) {
        this.#aiMessages.splice(i, 1);
        removed += 1;
      }
    }
    this.#aiSummaries.delete(`${tenantId}:${playbookId}:${scope}`);
    return removed;
  }

  async getAiSummary(
    tenantId: string,
    playbookId: string,
    scope: PlaybookAiScope,
  ): Promise<PlaybookAiSummaryRecord | null> {
    const found = this.#aiSummaries.get(`${tenantId}:${playbookId}:${scope}`);
    return found ? structuredClone(found) : null;
  }

  async upsertAiSummary(
    input: UpsertPlaybookAiSummaryInput,
  ): Promise<PlaybookAiSummaryRecord> {
    const record: PlaybookAiSummaryRecord = {
      tenantId: input.tenantId,
      playbookId: input.playbookId,
      scope: input.scope,
      summary: input.summary,
      coveredUntilId: input.coveredUntilId,
      updatedAt: new Date(),
    };
    this.#aiSummaries.set(
      `${input.tenantId}:${input.playbookId}:${input.scope}`,
      record,
    );
    return structuredClone(record);
  }
}
