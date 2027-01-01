import { randomUUID } from "node:crypto";
import type { PaginatedResult, PlaybookStatus } from "@pc/shared";
import {
  type CreatePlaybookRecordInput,
  type PlaybookListFilter,
  type PlaybookListRow,
  type PlaybookRecord,
  type PlaybookRepository,
  type PlaybookVersionRecord,
  type PublishPlaybookRecordInput,
  type UpdatePlaybookMetaPatch,
  type UpsertPlaybookDraftInput,
  stripDesignDependencyDisplayMeta,
} from "./repository.ts";

export class InMemoryPlaybookRepository implements PlaybookRepository {
  readonly #playbooks = new Map<string, PlaybookRecord>();
  readonly #versions = new Map<string, PlaybookVersionRecord>();

  async listPage(
    filter: PlaybookListFilter,
  ): Promise<PaginatedResult<PlaybookListRow>> {
    const kw = filter.keyword?.trim().toLowerCase();
    const matched = [...this.#playbooks.values()]
      .filter((pb) => {
        if (pb.tenantId !== filter.tenantId) return false;
        if (filter.status && pb.status !== filter.status) return false;
        if (kw) {
          const hay = `${pb.code} ${pb.name} ${pb.description}`.toLowerCase();
          if (!hay.includes(kw)) return false;
        }
        return true;
      })
      .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());

    const start = (filter.page - 1) * filter.pageSize;
    const slice = matched.slice(start, start + filter.pageSize);
    return {
      items: slice.map((pb) => {
        const active = pb.activeVersionId
          ? this.#versions.get(pb.activeVersionId)
          : null;
        const draft = [...this.#versions.values()].find(
          (v) =>
            v.tenantId === filter.tenantId &&
            v.playbookId === pb.id &&
            v.status === "draft",
        );
        return {
          playbook: structuredClone(pb),
          activeVersion:
            active && active.version !== null
              ? { id: active.id, version: active.version }
              : null,
          draftVersion: draft ? structuredClone(draft) : null,
        };
      }),
      total: matched.length,
      page: filter.page,
      pageSize: filter.pageSize,
    };
  }

  async findById(tenantId: string, id: string): Promise<PlaybookRecord | null> {
    const pb = this.#playbooks.get(id);
    if (!pb || pb.tenantId !== tenantId) return null;
    return structuredClone(pb);
  }

  async findByCode(
    tenantId: string,
    code: string,
  ): Promise<PlaybookRecord | null> {
    for (const pb of this.#playbooks.values()) {
      if (pb.tenantId === tenantId && pb.code === code) {
        return structuredClone(pb);
      }
    }
    return null;
  }

  async findDraftVersion(
    tenantId: string,
    playbookId: string,
  ): Promise<PlaybookVersionRecord | null> {
    for (const v of this.#versions.values()) {
      if (
        v.tenantId === tenantId &&
        v.playbookId === playbookId &&
        v.status === "draft"
      ) {
        return structuredClone(v);
      }
    }
    return null;
  }

  async listPublishedVersions(
    tenantId: string,
    playbookId: string,
  ): Promise<PlaybookVersionRecord[]> {
    return [...this.#versions.values()]
      .filter(
        (v) =>
          v.tenantId === tenantId &&
          v.playbookId === playbookId &&
          v.status === "published",
      )
      .sort((a, b) => (b.version ?? 0) - (a.version ?? 0))
      .map((v) => structuredClone(v));
  }

  async findActiveVersion(
    tenantId: string,
    playbookId: string,
  ): Promise<PlaybookVersionRecord | null> {
    const pb = this.#playbooks.get(playbookId);
    if (!pb || pb.tenantId !== tenantId || !pb.activeVersionId) return null;
    const active = this.#versions.get(pb.activeVersionId);
    return active ? structuredClone(active) : null;
  }

  async findVersionById(
    tenantId: string,
    playbookId: string,
    versionId: string,
  ): Promise<PlaybookVersionRecord | null> {
    const v = this.#versions.get(versionId);
    if (!v || v.tenantId !== tenantId || v.playbookId !== playbookId) {
      return null;
    }
    return structuredClone(v);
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
    const idSet = new Set(versionIds);
    const out: Array<{
      playbookVersionId: string;
      playbookId: string;
      playbookCode: string;
      playbookName: string;
      playbookVersion: number;
    }> = [];
    for (const v of this.#versions.values()) {
      if (v.tenantId !== tenantId || !idSet.has(v.id) || v.version === null) {
        continue;
      }
      const pb = this.#playbooks.get(v.playbookId);
      if (!pb) continue;
      out.push({
        playbookVersionId: v.id,
        playbookId: pb.id,
        playbookCode: pb.code,
        playbookName: pb.name,
        playbookVersion: v.version,
      });
    }
    return out;
  }

  async create(input: CreatePlaybookRecordInput): Promise<{
    playbook: PlaybookRecord;
    draft: PlaybookVersionRecord;
  }> {
    const now = new Date();
    const playbook: PlaybookRecord = {
      id: randomUUID(),
      tenantId: input.tenantId,
      code: input.code,
      name: input.name,
      description: input.description,
      icon: input.icon ? structuredClone(input.icon) : null,
      status: "draft",
      activeVersionId: null,
      createdBy: input.createdBy,
      updatedBy: input.createdBy,
      createdAt: now,
      updatedAt: now,
    };
    const draft: PlaybookVersionRecord = {
      id: randomUUID(),
      tenantId: input.tenantId,
      playbookId: playbook.id,
      status: "draft",
      version: null,
      requirements: input.initialDraft.requirements,
      design: structuredClone(input.initialDraft.design),
      develop: structuredClone(input.initialDraft.develop),
      test: structuredClone(input.initialDraft.test),
      stages: structuredClone(input.initialDraft.stages),
      changelog: "",
      createdBy: input.createdBy,
      updatedBy: input.createdBy,
      createdAt: now,
      updatedAt: now,
    };
    this.#playbooks.set(playbook.id, playbook);
    this.#versions.set(draft.id, draft);
    return {
      playbook: structuredClone(playbook),
      draft: structuredClone(draft),
    };
  }

  async updateMeta(
    tenantId: string,
    id: string,
    patch: UpdatePlaybookMetaPatch,
  ): Promise<PlaybookRecord | null> {
    const pb = this.#playbooks.get(id);
    if (!pb || pb.tenantId !== tenantId) return null;
    if (patch.name !== undefined) pb.name = patch.name;
    if (patch.description !== undefined) pb.description = patch.description;
    if (patch.icon !== undefined) {
      pb.icon = patch.icon ? structuredClone(patch.icon) : null;
    }
    pb.updatedBy = patch.updatedBy;
    pb.updatedAt = new Date();
    return structuredClone(pb);
  }

  async upsertDraft(
    tenantId: string,
    playbookId: string,
    input: UpsertPlaybookDraftInput,
  ): Promise<PlaybookVersionRecord | null> {
    const pb = this.#playbooks.get(playbookId);
    if (!pb || pb.tenantId !== tenantId) return null;
    const now = new Date();

    let draft: PlaybookVersionRecord | undefined;
    for (const v of this.#versions.values()) {
      if (
        v.tenantId === tenantId &&
        v.playbookId === playbookId &&
        v.status === "draft"
      ) {
        draft = v;
        break;
      }
    }

    if (draft) {
      draft.requirements = input.requirements;
      draft.design = structuredClone(input.design);
      draft.develop = structuredClone(input.develop);
      draft.test = structuredClone(input.test);
      draft.stages = structuredClone(input.stages);
      draft.updatedBy = input.updatedBy;
      draft.updatedAt = now;
    } else {
      draft = {
        id: randomUUID(),
        tenantId,
        playbookId,
        status: "draft",
        version: null,
        requirements: input.requirements,
        design: structuredClone(input.design),
        develop: structuredClone(input.develop),
        test: structuredClone(input.test),
        stages: structuredClone(input.stages),
        changelog: "",
        createdBy: input.updatedBy,
        updatedBy: input.updatedBy,
        createdAt: now,
        updatedAt: now,
      };
      this.#versions.set(draft.id, draft);
    }

    pb.updatedBy = input.updatedBy;
    pb.updatedAt = now;
    return structuredClone(draft);
  }

  async deleteDraft(tenantId: string, playbookId: string): Promise<boolean> {
    for (const [id, v] of this.#versions.entries()) {
      if (
        v.tenantId === tenantId &&
        v.playbookId === playbookId &&
        v.status === "draft"
      ) {
        this.#versions.delete(id);
        return true;
      }
    }
    return false;
  }

  async publishDraft(input: PublishPlaybookRecordInput): Promise<{
    playbook: PlaybookRecord;
    version: PlaybookVersionRecord;
  } | null> {
    const pb = this.#playbooks.get(input.playbookId);
    if (!pb || pb.tenantId !== input.tenantId) return null;

    let draft: PlaybookVersionRecord | undefined;
    let maxVersion = 0;
    for (const v of this.#versions.values()) {
      if (v.tenantId !== input.tenantId || v.playbookId !== input.playbookId) {
        continue;
      }
      if (v.status === "draft") {
        draft = v;
      } else if (v.version !== null && v.version > maxVersion) {
        maxVersion = v.version;
      }
    }
    if (!draft) return null;

    const now = new Date();
    draft.status = "published";
    draft.version = maxVersion + 1;
    draft.design = stripDesignDependencyDisplayMeta(draft.design);
    draft.stages = structuredClone(input.stages);
    draft.changelog = input.changelog;
    draft.updatedBy = input.publishedBy;
    draft.updatedAt = now;

    pb.status = pb.status === "disabled" ? "disabled" : "published";
    pb.activeVersionId = draft.id;
    pb.updatedBy = input.publishedBy;
    pb.updatedAt = now;

    return {
      playbook: structuredClone(pb),
      version: structuredClone(draft),
    };
  }

  async rollbackVersion(
    tenantId: string,
    playbookId: string,
    versionId: string,
    updatedBy: string,
  ): Promise<PlaybookRecord | null> {
    const pb = this.#playbooks.get(playbookId);
    if (!pb || pb.tenantId !== tenantId) return null;
    const target = this.#versions.get(versionId);
    if (
      !target ||
      target.tenantId !== tenantId ||
      target.playbookId !== playbookId ||
      target.status !== "published"
    ) {
      return null;
    }
    pb.activeVersionId = target.id;
    pb.updatedBy = updatedBy;
    pb.updatedAt = new Date();
    return structuredClone(pb);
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
    const pb = this.#playbooks.get(playbookId);
    if (!pb || pb.tenantId !== tenantId) return null;
    pb.status = status;
    pb.updatedBy = updatedBy;
    pb.updatedAt = new Date();
    return structuredClone(pb);
  }

  async delete(tenantId: string, id: string): Promise<boolean> {
    const pb = this.#playbooks.get(id);
    if (!pb || pb.tenantId !== tenantId) return false;
    this.#playbooks.delete(id);
    for (const [vid, v] of this.#versions.entries()) {
      if (v.playbookId === id) {
        this.#versions.delete(vid);
      }
    }
    return true;
  }
}
