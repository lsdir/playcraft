import { randomUUID } from "node:crypto";
import type {
  AppCredentialItem,
  AppCredentialLogItem,
  AppCredentialPlaybookRef,
  AppCredentialStatus,
  PaginatedResult,
  PlaybookAppCredentialGrantItem,
  TenantStatus,
} from "@pc/shared";
import type {
  AppCredentialAuthRecord,
  AppCredentialRepository,
  AppendAppCredentialLogInput,
  CreateAppCredentialRepoInput,
  ListAppCredentialLogsRepoFilter,
  ListAppCredentialsRepoFilter,
  UpdateAppCredentialRepoPatch,
} from "./repository.ts";

interface StoredCredential {
  id: string;
  tenantId: string;
  name: string;
  description: string;
  keyHash: string;
  rpsLimit: number | null;
  status: AppCredentialStatus;
  expiresAt: Date | null;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

interface StoredGrant {
  credentialId: string;
  playbookId: string;
  createdAt: Date;
}

interface StoredLog extends AppendAppCredentialLogInput {
  id: string;
  createdAt: Date;
}

export interface InMemoryAppCredentialRepositoryOptions {
  readonly resolvePlaybook?: (
    tenantId: string,
    playbookId: string,
  ) => AppCredentialPlaybookRef | null;
  readonly resolveTenantStatus?: (tenantId: string) => TenantStatus;
}

export class InMemoryAppCredentialRepository
  implements AppCredentialRepository
{
  readonly #credentials = new Map<string, StoredCredential>();
  readonly #grants: StoredGrant[] = [];
  readonly #logs: StoredLog[] = [];
  readonly #resolvePlaybook?: (
    tenantId: string,
    playbookId: string,
  ) => AppCredentialPlaybookRef | null;
  readonly #resolveTenantStatus: (tenantId: string) => TenantStatus;

  constructor(options: InMemoryAppCredentialRepositoryOptions = {}) {
    this.#resolvePlaybook = options.resolvePlaybook;
    this.#resolveTenantStatus = options.resolveTenantStatus ?? (() => "active");
  }

  #assertUniqueName(tenantId: string, name: string, excludeId?: string): void {
    for (const existing of this.#credentials.values()) {
      if (
        existing.tenantId === tenantId &&
        existing.name === name &&
        existing.id !== excludeId
      ) {
        const err = new Error("duplicate name") as Error & { code?: string };
        err.code = "23505";
        throw err;
      }
    }
  }

  #removeGrants(predicate: (grant: StoredGrant) => boolean): void {
    for (let i = this.#grants.length - 1; i >= 0; i -= 1) {
      const grant = this.#grants[i];
      if (grant && predicate(grant)) {
        this.#grants.splice(i, 1);
      }
    }
  }

  #buildItem(cred: StoredCredential): AppCredentialItem {
    const playbooks: AppCredentialPlaybookRef[] = [];
    for (const grant of this.#grants) {
      if (grant.credentialId !== cred.id) continue;
      const meta = this.#resolvePlaybook?.(cred.tenantId, grant.playbookId);
      playbooks.push(
        meta ?? {
          id: grant.playbookId,
          code: grant.playbookId,
          name: grant.playbookId,
          status: "published",
        },
      );
    }
    return {
      id: cred.id,
      tenantId: cred.tenantId,
      name: cred.name,
      description: cred.description,
      rpsLimit: cred.rpsLimit,
      status: cred.status,
      expiresAt: cred.expiresAt ? cred.expiresAt.toISOString() : null,
      playbooks,
      createdBy: cred.createdBy,
      updatedBy: cred.updatedBy,
      createdAt: cred.createdAt.toISOString(),
      updatedAt: cred.updatedAt.toISOString(),
    };
  }

  async listPage(
    filter: ListAppCredentialsRepoFilter,
  ): Promise<PaginatedResult<AppCredentialItem>> {
    const now = new Date();
    const keyword = filter.keyword?.toLowerCase();
    const matched = Array.from(this.#credentials.values())
      .filter((cred) => {
        if (cred.tenantId !== filter.tenantId) return false;
        if (
          keyword &&
          !cred.name.toLowerCase().includes(keyword) &&
          !cred.description.toLowerCase().includes(keyword)
        ) {
          return false;
        }
        if (filter.status === "disabled") {
          return cred.status === "disabled";
        }
        if (filter.status === "expired") {
          return (
            cred.status === "active" &&
            cred.expiresAt !== null &&
            cred.expiresAt <= now
          );
        }
        if (filter.status === "active") {
          return (
            cred.status === "active" &&
            (cred.expiresAt === null || cred.expiresAt > now)
          );
        }
        return true;
      })
      .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());

    const offset = (filter.page - 1) * filter.pageSize;
    return {
      items: matched
        .slice(offset, offset + filter.pageSize)
        .map((c) => this.#buildItem(c)),
      total: matched.length,
      page: filter.page,
      pageSize: filter.pageSize,
    };
  }

  async findById(
    tenantId: string,
    id: string,
  ): Promise<AppCredentialItem | null> {
    const cred = this.#credentials.get(id);
    if (!cred || cred.tenantId !== tenantId) return null;
    return this.#buildItem(cred);
  }

  async findAuthByKeyHash(
    keyHash: string,
  ): Promise<AppCredentialAuthRecord | null> {
    for (const cred of this.#credentials.values()) {
      if (cred.keyHash !== keyHash) continue;
      const playbookIds = new Set(
        this.#grants
          .filter((g) => g.credentialId === cred.id)
          .map((g) => g.playbookId),
      );
      return {
        id: cred.id,
        tenantId: cred.tenantId,
        tenantCode: cred.tenantId,
        tenantName: cred.tenantId,
        tenantStatus: this.#resolveTenantStatus(cred.tenantId),
        name: cred.name,
        rpsLimit: cred.rpsLimit,
        status: cred.status,
        expiresAt: cred.expiresAt,
        playbookIds,
      };
    }
    return null;
  }

  async findPlaybookIdsInTenant(
    tenantId: string,
    playbookIds: readonly string[],
  ): Promise<string[]> {
    if (!this.#resolvePlaybook) return [...playbookIds];
    return playbookIds.filter(
      (id) => this.#resolvePlaybook?.(tenantId, id) !== null,
    );
  }

  async create(
    input: CreateAppCredentialRepoInput,
  ): Promise<AppCredentialItem> {
    this.#assertUniqueName(input.tenantId, input.name);
    const now = new Date();
    const record: StoredCredential = {
      id: randomUUID(),
      tenantId: input.tenantId,
      name: input.name,
      description: input.description,
      keyHash: input.keyHash,
      rpsLimit: input.rpsLimit,
      status: "active",
      expiresAt: input.expiresAt,
      createdBy: input.createdBy,
      updatedBy: input.createdBy,
      createdAt: now,
      updatedAt: now,
    };
    this.#credentials.set(record.id, record);
    for (const playbookId of input.playbookIds) {
      this.#grants.push({
        credentialId: record.id,
        playbookId,
        createdAt: now,
      });
    }
    return this.#buildItem(record);
  }

  async update(
    tenantId: string,
    id: string,
    patch: UpdateAppCredentialRepoPatch,
  ): Promise<AppCredentialItem | null> {
    const record = this.#credentials.get(id);
    if (!record || record.tenantId !== tenantId) return null;

    if (patch.name !== undefined && patch.name !== record.name) {
      this.#assertUniqueName(tenantId, patch.name, id);
      record.name = patch.name;
    }
    if (patch.description !== undefined) record.description = patch.description;
    if (patch.rpsLimit !== undefined) record.rpsLimit = patch.rpsLimit;
    if (patch.status !== undefined) record.status = patch.status;
    if (patch.expiresAt !== undefined) record.expiresAt = patch.expiresAt;
    record.updatedBy = patch.updatedBy;
    record.updatedAt = new Date();

    if (patch.playbookIds !== undefined) {
      this.#removeGrants((g) => g.credentialId === id);
      const now = new Date();
      for (const playbookId of patch.playbookIds) {
        this.#grants.push({
          credentialId: id,
          playbookId,
          createdAt: now,
        });
      }
    }

    return this.#buildItem(record);
  }

  async delete(tenantId: string, id: string): Promise<boolean> {
    const record = this.#credentials.get(id);
    if (!record || record.tenantId !== tenantId) return false;
    this.#credentials.delete(id);
    this.#removeGrants((g) => g.credentialId === id);
    for (const log of this.#logs) {
      if (log.credentialId === id) {
        (log as { credentialId: string | null }).credentialId = null;
      }
    }
    return true;
  }

  async listPlaybookGrants(
    tenantId: string,
    playbookId: string,
  ): Promise<PlaybookAppCredentialGrantItem[]> {
    const results: PlaybookAppCredentialGrantItem[] = [];
    for (const grant of this.#grants) {
      if (grant.playbookId !== playbookId) continue;
      const cred = this.#credentials.get(grant.credentialId);
      if (!cred || cred.tenantId !== tenantId) continue;
      results.push({
        credentialId: cred.id,
        credentialName: cred.name,
        description: cred.description,
        status: cred.status,
        rpsLimit: cred.rpsLimit,
        expiresAt: cred.expiresAt ? cred.expiresAt.toISOString() : null,
        grantedAt: grant.createdAt.toISOString(),
      });
    }
    return results.sort((a, b) => b.grantedAt.localeCompare(a.grantedAt));
  }

  async addPlaybookGrant(
    tenantId: string,
    playbookId: string,
    credentialId: string,
  ): Promise<boolean> {
    const cred = this.#credentials.get(credentialId);
    if (!cred || cred.tenantId !== tenantId) return false;
    const exists = this.#grants.some(
      (g) => g.credentialId === credentialId && g.playbookId === playbookId,
    );
    if (!exists) {
      this.#grants.push({
        credentialId,
        playbookId,
        createdAt: new Date(),
      });
    }
    return true;
  }

  async removePlaybookGrant(
    tenantId: string,
    playbookId: string,
    credentialId: string,
  ): Promise<boolean> {
    const cred = this.#credentials.get(credentialId);
    if (!cred || cred.tenantId !== tenantId) return false;
    this.#removeGrants(
      (g) => g.credentialId === credentialId && g.playbookId === playbookId,
    );
    return true;
  }

  async appendLog(input: AppendAppCredentialLogInput): Promise<void> {
    this.#logs.push({
      ...input,
      id: randomUUID(),
      createdAt: new Date(),
    });
  }

  async listLogsPage(
    filter: ListAppCredentialLogsRepoFilter,
  ): Promise<PaginatedResult<AppCredentialLogItem>> {
    const codeKw = filter.playbookCode?.toLowerCase();
    const matched = this.#logs
      .filter((log) => {
        if (log.tenantId !== filter.tenantId) return false;
        if (filter.credentialId && log.credentialId !== filter.credentialId) {
          return false;
        }
        if (filter.outcome && log.outcome !== filter.outcome) return false;
        if (codeKw && !log.playbookCode.toLowerCase().includes(codeKw)) {
          return false;
        }
        if (filter.traceId && log.traceId !== filter.traceId) return false;
        if (filter.from && log.createdAt < filter.from) return false;
        if (filter.to && log.createdAt > filter.to) return false;
        return true;
      })
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

    const offset = (filter.page - 1) * filter.pageSize;
    return {
      items: matched.slice(offset, offset + filter.pageSize).map((log) => ({
        id: log.id,
        tenantId: log.tenantId,
        credentialId: log.credentialId,
        credentialName: log.credentialName,
        method: log.method,
        path: log.path,
        playbookCode: log.playbookCode,
        statusCode: log.statusCode,
        outcome: log.outcome,
        errorCode: log.errorCode,
        traceId: log.traceId,
        ip: log.ip,
        durationMs: log.durationMs,
        createdAt: log.createdAt.toISOString(),
      })),
      total: matched.length,
      page: filter.page,
      pageSize: filter.pageSize,
    };
  }

  async deleteLogsOlderThan(cutoff: Date): Promise<number> {
    let removed = 0;
    for (let i = this.#logs.length - 1; i >= 0; i -= 1) {
      const log = this.#logs[i];
      if (log && log.createdAt < cutoff) {
        this.#logs.splice(i, 1);
        removed += 1;
      }
    }
    return removed;
  }
}
