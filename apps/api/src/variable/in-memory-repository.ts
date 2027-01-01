import { randomUUID } from "node:crypto";
import type {
  ListVariableAppsFilter,
  ListVariablesFilter,
  VariableAppRecord,
  VariableRecord,
  VariableRepository,
} from "./repository.ts";

export class InMemoryVariableRepository implements VariableRepository {
  readonly #apps = new Map<string, VariableAppRecord>();
  readonly #vars = new Map<string, VariableRecord>();

  async listApps(
    filter: ListVariableAppsFilter,
  ): Promise<{ items: VariableAppRecord[]; total: number }> {
    const nameQ = filter.name?.trim().toLowerCase() ?? "";
    const codeQ = filter.code?.trim().toLowerCase() ?? "";
    const matched = [...this.#apps.values()]
      .filter((a) => a.tenantId === filter.tenantId)
      .filter((a) => !nameQ || a.name.toLowerCase().includes(nameQ))
      .filter((a) => !codeQ || a.code.toLowerCase().includes(codeQ))
      .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());

    const offset = (filter.page - 1) * filter.pageSize;
    return {
      items: matched.slice(offset, offset + filter.pageSize),
      total: matched.length,
    };
  }

  async findAppById(
    tenantId: string,
    id: string,
  ): Promise<VariableAppRecord | null> {
    const row = this.#apps.get(id);
    return row && row.tenantId === tenantId ? row : null;
  }

  async findAppByCode(
    tenantId: string,
    code: string,
  ): Promise<VariableAppRecord | null> {
    for (const row of this.#apps.values()) {
      if (row.tenantId === tenantId && row.code === code) return row;
    }
    return null;
  }

  async createApp(input: {
    tenantId: string;
    code: string;
    name: string;
    description: string;
    actor: string;
  }): Promise<VariableAppRecord> {
    const now = new Date();
    const record: VariableAppRecord = {
      id: randomUUID(),
      tenantId: input.tenantId,
      code: input.code,
      name: input.name,
      description: input.description,
      createdBy: input.actor,
      updatedBy: input.actor,
      createdAt: now,
      updatedAt: now,
    };
    this.#apps.set(record.id, record);
    return record;
  }

  async updateApp(input: {
    tenantId: string;
    id: string;
    name?: string;
    description?: string;
    actor: string;
  }): Promise<VariableAppRecord | null> {
    const existing = await this.findAppById(input.tenantId, input.id);
    if (!existing) return null;
    const next: VariableAppRecord = {
      ...existing,
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.description !== undefined
        ? { description: input.description }
        : {}),
      updatedBy: input.actor,
      updatedAt: new Date(),
    };
    this.#apps.set(next.id, next);
    return next;
  }

  async deleteApp(tenantId: string, id: string): Promise<boolean> {
    const existing = await this.findAppById(tenantId, id);
    if (!existing) return false;
    this.#apps.delete(id);
    for (const [vid, v] of this.#vars.entries()) {
      if (v.appId === id) this.#vars.delete(vid);
    }
    return true;
  }

  async listVariables(
    filter: ListVariablesFilter,
  ): Promise<{ items: VariableRecord[]; total: number }> {
    const keyQ = filter.key?.trim().toLowerCase() ?? "";
    const matched = [...this.#vars.values()]
      .filter((v) => v.tenantId === filter.tenantId && v.appId === filter.appId)
      .filter((v) => !keyQ || v.key.toLowerCase().includes(keyQ))
      .filter(
        (v) =>
          filter.encrypted === undefined || v.encrypted === filter.encrypted,
      )
      .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());

    const offset = (filter.page - 1) * filter.pageSize;
    return {
      items: matched.slice(offset, offset + filter.pageSize),
      total: matched.length,
    };
  }

  async listAllTenantVariablesWithAppCode(
    tenantId: string,
  ): Promise<Array<{ appCode: string; variable: VariableRecord }>> {
    const result: Array<{ appCode: string; variable: VariableRecord }> = [];
    for (const v of this.#vars.values()) {
      if (v.tenantId !== tenantId) continue;
      const app = this.#apps.get(v.appId);
      if (!app) continue;
      result.push({ appCode: app.code, variable: v });
    }
    return result;
  }

  async findVariableById(
    tenantId: string,
    appId: string,
    id: string,
  ): Promise<VariableRecord | null> {
    const row = this.#vars.get(id);
    return row && row.tenantId === tenantId && row.appId === appId ? row : null;
  }

  async findVariableByKey(
    tenantId: string,
    appId: string,
    key: string,
  ): Promise<VariableRecord | null> {
    for (const row of this.#vars.values()) {
      if (row.tenantId === tenantId && row.appId === appId && row.key === key) {
        return row;
      }
    }
    return null;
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
    const now = new Date();
    const record: VariableRecord = {
      id: randomUUID(),
      tenantId: input.tenantId,
      appId: input.appId,
      key: input.key,
      encrypted: input.encrypted,
      value: input.value,
      description: input.description,
      createdBy: input.actor,
      updatedBy: input.actor,
      createdAt: now,
      updatedAt: now,
    };
    this.#vars.set(record.id, record);
    const app = this.#apps.get(input.appId);
    if (app) {
      this.#apps.set(app.id, {
        ...app,
        updatedAt: now,
        updatedBy: input.actor,
      });
    }
    return record;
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
    const existing = await this.findVariableById(
      input.tenantId,
      input.appId,
      input.id,
    );
    if (!existing) return null;
    const now = new Date();
    const next: VariableRecord = {
      ...existing,
      ...(input.encrypted !== undefined ? { encrypted: input.encrypted } : {}),
      ...(input.value !== undefined ? { value: input.value } : {}),
      ...(input.description !== undefined
        ? { description: input.description }
        : {}),
      updatedBy: input.actor,
      updatedAt: now,
    };
    this.#vars.set(next.id, next);
    const app = this.#apps.get(input.appId);
    if (app) {
      this.#apps.set(app.id, {
        ...app,
        updatedAt: now,
        updatedBy: input.actor,
      });
    }
    return next;
  }

  async deleteVariable(
    tenantId: string,
    appId: string,
    id: string,
  ): Promise<boolean> {
    const existing = await this.findVariableById(tenantId, appId, id);
    if (!existing) return false;
    this.#vars.delete(id);
    return true;
  }
}
