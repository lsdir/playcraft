import { randomUUID } from "node:crypto";
import type {
  ConnectorGrantSubjectType,
  ConnectorStatus,
  PaginatedResult,
} from "@pc/shared";
import type {
  ConnectorGrantRecord,
  ConnectorListFilter,
  ConnectorListRow,
  ConnectorRecord,
  ConnectorRepository,
  ConnectorVersionRecord,
  CreateConnectorInput,
  UpdateConnectorPatch,
} from "./repository.ts";

export class InMemoryConnectorRepository implements ConnectorRepository {
  readonly #connectors = new Map<string, ConnectorRecord>();
  readonly #versions = new Map<string, ConnectorVersionRecord>();
  readonly #grants = new Map<string, ConnectorGrantRecord>();
  readonly #refCounts = new Map<string, number>();
  readonly #bindings = new Map<
    string,
    Array<{ alias: string; connectorVersionId: string }>
  >();

  setReferenceCount(connectorId: string, count: number): void {
    this.#refCounts.set(connectorId, count);
  }

  async list(
    filter: ConnectorListFilter,
  ): Promise<PaginatedResult<ConnectorListRow>> {
    const kw = filter.keyword?.trim().toLowerCase();
    const matched = [...this.#connectors.values()]
      .filter((c) => {
        if (c.tenantId !== filter.tenantId) return false;
        if (
          filter.allowedConnectorIds &&
          !filter.allowedConnectorIds.includes(c.id)
        ) {
          return false;
        }
        if (filter.type && c.type !== filter.type) return false;
        if (filter.status && c.status !== filter.status) return false;
        if (
          kw &&
          !c.name.toLowerCase().includes(kw) &&
          !c.code.toLowerCase().includes(kw)
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());

    const start = (filter.page - 1) * filter.pageSize;
    return {
      items: matched.slice(start, start + filter.pageSize).map((c) => {
        const active = c.activeVersionId
          ? this.#versions.get(c.activeVersionId)
          : undefined;
        return {
          connector: structuredClone(c),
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

  async findById(
    tenantId: string,
    id: string,
  ): Promise<ConnectorRecord | null> {
    const row = this.#connectors.get(id);
    if (!row || row.tenantId !== tenantId) return null;
    return structuredClone(row);
  }

  async findByCode(
    tenantId: string,
    code: string,
  ): Promise<ConnectorRecord | null> {
    for (const row of this.#connectors.values()) {
      if (row.tenantId === tenantId && row.code === code) {
        return structuredClone(row);
      }
    }
    return null;
  }

  async listVersions(
    tenantId: string,
    connectorId: string,
  ): Promise<ConnectorVersionRecord[]> {
    return [...this.#versions.values()]
      .filter((v) => v.tenantId === tenantId && v.connectorId === connectorId)
      .sort((a, b) => b.version - a.version)
      .map((v) => structuredClone(v));
  }

  async findVersionById(
    tenantId: string,
    versionId: string,
  ): Promise<ConnectorVersionRecord | null> {
    const v = this.#versions.get(versionId);
    if (!v || v.tenantId !== tenantId) return null;
    return structuredClone(v);
  }

  async listPlaybookVersionBindings(
    tenantId: string,
    playbookVersionId: string,
  ) {
    const items = this.#bindings.get(playbookVersionId) ?? [];
    const results = [];
    for (const item of items) {
      const ver = this.#versions.get(item.connectorVersionId);
      if (!ver || ver.tenantId !== tenantId) continue;
      const conn = this.#connectors.get(ver.connectorId);
      if (!conn) continue;
      results.push({
        alias: item.alias,
        connectorVersionId: ver.id,
        connectorId: conn.id,
        connectorCode: conn.code,
        connectorName: conn.name,
        connectorVersion: ver.version,
        type: conn.type,
      });
    }
    return results;
  }

  async replacePlaybookVersionBindings(
    _tenantId: string,
    playbookVersionId: string,
    bindings: Array<{ alias: string; connectorVersionId: string }>,
  ): Promise<void> {
    this.#bindings.set(playbookVersionId, structuredClone(bindings));
  }

  async listGrants(
    tenantId: string,
    connectorId: string,
  ): Promise<ConnectorGrantRecord[]> {
    return [...this.#grants.values()]
      .filter((g) => g.tenantId === tenantId && g.connectorId === connectorId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map((g) => structuredClone(g));
  }

  async listGrantedConnectorIds(
    tenantId: string,
    userId: string,
    roleIds: readonly string[],
  ): Promise<string[]> {
    const ids = new Set<string>();
    const roleSet = new Set(roleIds);
    for (const g of this.#grants.values()) {
      if (g.tenantId !== tenantId) continue;
      if (g.subjectType === "user" && g.subjectId === userId) {
        ids.add(g.connectorId);
      } else if (g.subjectType === "role" && roleSet.has(g.subjectId)) {
        ids.add(g.connectorId);
      }
    }
    return [...ids];
  }

  async hasConnectorAccess(
    tenantId: string,
    connectorId: string,
    userId: string,
    roleIds: readonly string[],
  ): Promise<boolean> {
    const roleSet = new Set(roleIds);
    for (const g of this.#grants.values()) {
      if (g.tenantId !== tenantId || g.connectorId !== connectorId) continue;
      if (g.subjectType === "user" && g.subjectId === userId) return true;
      if (g.subjectType === "role" && roleSet.has(g.subjectId)) return true;
    }
    return false;
  }

  async countPlaybookReferences(
    _tenantId: string,
    connectorId: string,
  ): Promise<number> {
    return this.#refCounts.get(connectorId) ?? 0;
  }

  async create(input: CreateConnectorInput): Promise<ConnectorRecord> {
    const now = new Date();
    const record: ConnectorRecord = {
      id: randomUUID(),
      tenantId: input.tenantId,
      code: input.code,
      name: input.name,
      description: input.description,
      icon: structuredClone(input.icon),
      type: input.type,
      status: "draft",
      activeVersionId: null,
      draft: structuredClone(input.draft),
      createdBy: input.createdBy,
      updatedBy: input.createdBy,
      createdAt: now,
      updatedAt: now,
    };
    this.#connectors.set(record.id, record);
    return structuredClone(record);
  }

  async update(
    tenantId: string,
    id: string,
    patch: UpdateConnectorPatch,
  ): Promise<ConnectorRecord | null> {
    const existing = this.#connectors.get(id);
    if (!existing || existing.tenantId !== tenantId) return null;
    const updated: ConnectorRecord = {
      ...existing,
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.description !== undefined
        ? { description: patch.description }
        : {}),
      ...(patch.icon !== undefined
        ? { icon: structuredClone(patch.icon) }
        : {}),
      ...(patch.status !== undefined ? { status: patch.status } : {}),
      ...(patch.draft !== undefined
        ? { draft: patch.draft ? structuredClone(patch.draft) : null }
        : {}),
      updatedBy: patch.updatedBy,
      updatedAt: new Date(),
    };
    this.#connectors.set(id, updated);
    return structuredClone(updated);
  }

  async remove(tenantId: string, id: string): Promise<boolean> {
    const existing = this.#connectors.get(id);
    if (!existing || existing.tenantId !== tenantId) return false;
    this.#connectors.delete(id);
    for (const [vid, v] of this.#versions.entries()) {
      if (v.connectorId === id) this.#versions.delete(vid);
    }
    for (const [gid, g] of this.#grants.entries()) {
      if (g.connectorId === id) this.#grants.delete(gid);
    }
    return true;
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
    const existing = this.#connectors.get(input.connectorId);
    if (!existing || existing.tenantId !== input.tenantId || !existing.draft) {
      return null;
    }
    const versions = await this.listVersions(input.tenantId, input.connectorId);
    const nextVersion =
      versions.reduce((max, v) => Math.max(max, v.version), 0) + 1;
    const now = new Date();
    const version: ConnectorVersionRecord = {
      id: randomUUID(),
      tenantId: input.tenantId,
      connectorId: input.connectorId,
      version: nextVersion,
      config: structuredClone(existing.draft.config),
      schemas: structuredClone(existing.draft.schemas),
      changelog: input.changelog.trim() || `发布 v${nextVersion}`,
      createdBy: input.createdBy,
      createdAt: now,
    };
    this.#versions.set(version.id, version);
    const nextStatus: ConnectorStatus =
      existing.status === "draft" ? "enabled" : existing.status;
    const updated: ConnectorRecord = {
      ...existing,
      activeVersionId: version.id,
      status: nextStatus,
      draft: null,
      updatedBy: input.createdBy,
      updatedAt: now,
    };
    this.#connectors.set(input.connectorId, updated);
    return {
      connector: structuredClone(updated),
      version: structuredClone(version),
    };
  }

  async resetDraft(
    tenantId: string,
    connectorId: string,
    updatedBy: string,
  ): Promise<ConnectorRecord | null> {
    const existing = this.#connectors.get(connectorId);
    if (!existing || existing.tenantId !== tenantId) return null;
    const updated: ConnectorRecord = {
      ...existing,
      draft: null,
      updatedBy,
      updatedAt: new Date(),
    };
    this.#connectors.set(connectorId, updated);
    return structuredClone(updated);
  }

  async addGrant(input: {
    tenantId: string;
    connectorId: string;
    subjectType: ConnectorGrantSubjectType;
    subjectId: string;
    createdBy: string;
  }): Promise<ConnectorGrantRecord> {
    for (const g of this.#grants.values()) {
      if (
        g.connectorId === input.connectorId &&
        g.subjectType === input.subjectType &&
        g.subjectId === input.subjectId
      ) {
        return structuredClone(g);
      }
    }
    const grant: ConnectorGrantRecord = {
      id: randomUUID(),
      tenantId: input.tenantId,
      connectorId: input.connectorId,
      subjectType: input.subjectType,
      subjectId: input.subjectId,
      createdBy: input.createdBy,
      createdAt: new Date(),
    };
    this.#grants.set(grant.id, grant);
    return structuredClone(grant);
  }

  async removeGrant(
    tenantId: string,
    connectorId: string,
    subjectType: ConnectorGrantSubjectType,
    subjectId: string,
  ): Promise<boolean> {
    for (const [id, g] of this.#grants.entries()) {
      if (
        g.tenantId === tenantId &&
        g.connectorId === connectorId &&
        g.subjectType === subjectType &&
        g.subjectId === subjectId
      ) {
        this.#grants.delete(id);
        return true;
      }
    }
    return false;
  }
}
