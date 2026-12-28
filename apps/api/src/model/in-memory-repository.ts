import { randomUUID } from "node:crypto";
import type { PaginatedResult } from "@pc/shared";
import type {
  CreateModelProviderRecordInput,
  ModelProviderListFilter,
  ModelProviderRecord,
  ModelProviderRepository,
  UpdateModelProviderRecordPatch,
} from "./repository.ts";

/**
 * In-memory test double for unit and route integration tests only.
 * Production code must use PgModelProviderRepository.
 */
export class InMemoryModelProviderRepository
  implements ModelProviderRepository
{
  readonly #records = new Map<string, ModelProviderRecord>();

  async listByTenant(tenantId: string): Promise<ModelProviderRecord[]> {
    return Array.from(this.#records.values())
      .filter((r) => r.tenantId === tenantId)
      .sort(
        (a, b) =>
          a.createdAt.getTime() - b.createdAt.getTime() ||
          a.id.localeCompare(b.id),
      )
      .map(cloneRecord);
  }

  async listPage(
    filter: ModelProviderListFilter,
  ): Promise<PaginatedResult<ModelProviderRecord>> {
    const nameQ = filter.name?.toLowerCase();
    const matched = (await this.listByTenant(filter.tenantId)).filter((r) => {
      if (nameQ && !r.name.toLowerCase().includes(nameQ)) return false;
      if (filter.protocol && r.protocol !== filter.protocol) return false;
      if (filter.enabled !== undefined && r.enabled !== filter.enabled) {
        return false;
      }
      return true;
    });
    const offset = (filter.page - 1) * filter.pageSize;
    return {
      items: matched.slice(offset, offset + filter.pageSize),
      total: matched.length,
      page: filter.page,
      pageSize: filter.pageSize,
    };
  }

  async findById(
    tenantId: string,
    id: string,
  ): Promise<ModelProviderRecord | null> {
    const record = this.#records.get(id);
    if (!record || record.tenantId !== tenantId) return null;
    return cloneRecord(record);
  }

  async findByIds(
    tenantId: string,
    ids: readonly string[],
  ): Promise<ModelProviderRecord[]> {
    const uniqueIds = new Set(ids.filter(Boolean));
    const matched: ModelProviderRecord[] = [];
    for (const id of uniqueIds) {
      const record = this.#records.get(id);
      if (record && record.tenantId === tenantId) {
        matched.push(cloneRecord(record));
      }
    }
    return matched;
  }

  async findByCode(
    tenantId: string,
    code: string,
  ): Promise<ModelProviderRecord | null> {
    for (const record of this.#records.values()) {
      if (record.tenantId === tenantId && record.code === code) {
        return cloneRecord(record);
      }
    }
    return null;
  }

  async findByName(
    tenantId: string,
    name: string,
  ): Promise<ModelProviderRecord | null> {
    for (const record of this.#records.values()) {
      if (record.tenantId === tenantId && record.name === name) {
        return cloneRecord(record);
      }
    }
    return null;
  }

  async create(
    input: CreateModelProviderRecordInput,
  ): Promise<ModelProviderRecord> {
    const now = new Date();
    const record: ModelProviderRecord = {
      id: randomUUID(),
      tenantId: input.tenantId,
      code: input.code,
      name: input.name,
      protocol: input.protocol,
      baseUrl: input.baseUrl,
      apiKeyEncrypted: input.apiKeyEncrypted,
      apiKeyMasked: input.apiKeyMasked,
      models: structuredClone(input.models),
      enabled: input.enabled,
      description: input.description,
      createdAt: now,
      updatedAt: now,
    };
    this.#records.set(record.id, record);
    return cloneRecord(record);
  }

  async update(
    tenantId: string,
    id: string,
    patch: UpdateModelProviderRecordPatch,
  ): Promise<ModelProviderRecord | null> {
    const record = this.#records.get(id);
    if (!record || record.tenantId !== tenantId) return null;

    if (patch.name !== undefined) record.name = patch.name;
    if (patch.protocol !== undefined) record.protocol = patch.protocol;
    if (patch.baseUrl !== undefined) record.baseUrl = patch.baseUrl;
    if (patch.apiKeyEncrypted !== undefined) {
      record.apiKeyEncrypted = patch.apiKeyEncrypted;
    }
    if (patch.apiKeyMasked !== undefined) {
      record.apiKeyMasked = patch.apiKeyMasked;
    }
    if (patch.models !== undefined) {
      record.models = structuredClone(patch.models);
    }
    if (patch.enabled !== undefined) record.enabled = patch.enabled;
    if (patch.description !== undefined) record.description = patch.description;
    record.updatedAt = new Date();
    return cloneRecord(record);
  }

  async delete(tenantId: string, id: string): Promise<boolean> {
    const record = this.#records.get(id);
    if (!record || record.tenantId !== tenantId) return false;
    return this.#records.delete(id);
  }
}

function cloneRecord(record: ModelProviderRecord): ModelProviderRecord {
  return {
    ...record,
    models: structuredClone(record.models),
  };
}
