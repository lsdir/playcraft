import type {
  ConnectorDetail,
  ConnectorDraft,
  ConnectorGrantItem,
  ConnectorGrantSubjectType,
  ConnectorItem,
  ConnectorStatus,
  ConnectorType,
  ConnectorVersionItem,
  PaginatedResult,
  PlaybookConnectorBinding,
  PlaybookIcon,
  ResolvedPlaybookConnector,
  RuntimeConnectorTestResult,
} from "@pc/shared";
import { AppError } from "../errors.ts";
import type { ConnectorRuntimeExecutor } from "../playbook/runner.ts";
import {
  type VariableService,
  redactSecretValues,
  resolveConnectorVariables,
} from "../variable/service.ts";
import type {
  ConnectorGrantRecord,
  ConnectorRecord,
  ConnectorRepository,
  ConnectorVersionRecord,
} from "./repository.ts";
import {
  assertConnectorCode,
  assertConnectorName,
  assertConnectorStatus,
  assertConnectorType,
  assertGrantSubjectType,
  validateConnectorDraft,
  validateHttpConnectorConfig,
} from "./validation.ts";

export type ConnectorTestResponse = RuntimeConnectorTestResult;

const DEFAULT_HTTP_DRAFT: ConnectorDraft = {
  config: {
    method: "POST",
    url: "https://api.example.com/v1/items",
    headers: [
      { key: "Content-Type", value: "application/json", enabled: true },
    ],
    query: [],
    bodyType: "json",
    body: "{}",
    timeoutMs: 15_000,
  },
  schemas: {
    input: { type: "object", properties: {} },
    output: { type: "json", schema: { type: "object", properties: {} } },
  },
};

function toConnectorItem(
  row: ConnectorRecord,
  activeVersion: { id: string; version: number } | null,
): ConnectorItem {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    description: row.description,
    icon: row.icon,
    type: row.type,
    status: row.status,
    activeVersionId: row.activeVersionId,
    activeVersion: activeVersion?.version ?? null,
    hasUnpublishedChanges: row.draft !== null,
    createdBy: row.createdBy,
    updatedBy: row.updatedBy,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toVersionItem(
  row: ConnectorVersionRecord,
  activeVersionId: string | null,
): ConnectorVersionItem {
  return {
    id: row.id,
    version: row.version,
    isActive: row.id === activeVersionId,
    config: row.config,
    schemas: row.schemas,
    changelog: row.changelog,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
  };
}

function toGrantItem(row: ConnectorGrantRecord): ConnectorGrantItem {
  return {
    subjectType: row.subjectType,
    subjectId: row.subjectId,
    subjectLabel: row.subjectLabel ?? row.subjectId,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
  };
}

export class ConnectorService {
  readonly #repo: ConnectorRepository;
  readonly #runtimeExecutor?: ConnectorRuntimeExecutor;
  readonly #variableService?: VariableService;

  constructor(
    repo: ConnectorRepository,
    runtimeExecutor?: ConnectorRuntimeExecutor,
    variableService?: VariableService,
  ) {
    this.#repo = repo;
    this.#runtimeExecutor = runtimeExecutor;
    this.#variableService = variableService;
  }

  async listConnectors(
    tenantId: string,
    query: {
      keyword?: string;
      type?: ConnectorType;
      status?: ConnectorStatus;
      page?: number;
      pageSize?: number;
      accessFilter?: {
        userId: string;
        roleIds: readonly string[];
      };
    },
  ): Promise<PaginatedResult<ConnectorItem>> {
    const page =
      query.page && Number.isFinite(query.page) && query.page > 0
        ? Math.floor(query.page)
        : 1;
    const pageSize =
      query.pageSize && Number.isFinite(query.pageSize) && query.pageSize > 0
        ? Math.min(100, Math.floor(query.pageSize))
        : 12;

    const allowedConnectorIds = query.accessFilter
      ? await this.#repo.listGrantedConnectorIds(
          tenantId,
          query.accessFilter.userId,
          query.accessFilter.roleIds,
        )
      : undefined;

    const result = await this.#repo.list({
      tenantId,
      keyword: query.keyword,
      type: query.type,
      status: query.status,
      page,
      pageSize,
      ...(allowedConnectorIds !== undefined ? { allowedConnectorIds } : {}),
    });
    return {
      ...result,
      items: result.items.map((row) =>
        toConnectorItem(row.connector, row.activeVersion),
      ),
    };
  }

  async hasConnectorAccess(
    tenantId: string,
    connectorId: string,
    userId: string,
    roleIds: readonly string[],
  ): Promise<boolean> {
    return this.#repo.hasConnectorAccess(
      tenantId,
      connectorId,
      userId,
      roleIds,
    );
  }

  async #requireConnector(
    tenantId: string,
    id: string,
  ): Promise<ConnectorRecord> {
    const connector = await this.#repo.findById(tenantId, id);
    if (!connector) {
      throw new AppError(404, "CONNECTOR_NOT_FOUND", "连接器不存在");
    }
    return connector;
  }

  async getConnectorDetail(
    tenantId: string,
    id: string,
  ): Promise<ConnectorDetail> {
    const connector = await this.#requireConnector(tenantId, id);
    const [versions, grants] = await Promise.all([
      this.#repo.listVersions(tenantId, id),
      this.#repo.listGrants(tenantId, id),
    ]);
    const active = connector.activeVersionId
      ? (versions.find((v) => v.id === connector.activeVersionId) ?? null)
      : null;
    return {
      ...toConnectorItem(
        connector,
        active ? { id: active.id, version: active.version } : null,
      ),
      draft: connector.draft,
      versions: versions.map((v) =>
        toVersionItem(v, connector.activeVersionId),
      ),
      grants: grants.map(toGrantItem),
    };
  }

  async createConnector(
    tenantId: string,
    actor: string,
    body: {
      code?: unknown;
      name?: unknown;
      description?: unknown;
      icon?: unknown;
      type?: unknown;
    },
  ): Promise<ConnectorDetail> {
    const code = assertConnectorCode(body.code);
    const name = assertConnectorName(body.name);
    const type =
      body.type !== undefined ? assertConnectorType(body.type) : "http";
    const description =
      typeof body.description === "string"
        ? body.description.trim().slice(0, 500)
        : "";
    const icon = (body.icon ?? null) as PlaybookIcon | null;

    const existing = await this.#repo.findByCode(tenantId, code);
    if (existing) {
      throw new AppError(409, "CONNECTOR_CODE_EXISTS", "连接器编码已存在");
    }

    const created = await this.#repo.create({
      tenantId,
      code,
      name,
      description,
      icon,
      type,
      draft: structuredClone(DEFAULT_HTTP_DRAFT),
      createdBy: actor,
    });
    return this.getConnectorDetail(tenantId, created.id);
  }

  async updateConnector(
    tenantId: string,
    id: string,
    actor: string,
    body: {
      name?: unknown;
      description?: unknown;
      icon?: unknown;
      status?: unknown;
      draft?: unknown;
    },
  ): Promise<ConnectorDetail> {
    const current = await this.#requireConnector(tenantId, id);

    const nextName =
      body.name !== undefined ? assertConnectorName(body.name) : undefined;
    const nextDescription =
      body.description !== undefined
        ? typeof body.description === "string"
          ? body.description.trim().slice(0, 500)
          : ""
        : undefined;
    const nextIcon =
      body.icon !== undefined ? (body.icon as PlaybookIcon | null) : undefined;
    const nextStatus =
      body.status !== undefined
        ? assertConnectorStatus(body.status)
        : undefined;
    if (
      nextStatus !== undefined &&
      nextStatus !== "draft" &&
      !current.activeVersionId
    ) {
      throw new AppError(
        400,
        "CONNECTOR_NOT_PUBLISHED",
        "未发布的连接器不能启用或停用",
      );
    }
    const nextDraft =
      body.draft !== undefined
        ? body.draft === null
          ? null
          : validateConnectorDraft(body.draft)
        : undefined;

    await this.#repo.update(tenantId, id, {
      name: nextName,
      description: nextDescription,
      icon: nextIcon,
      status: nextStatus,
      draft: nextDraft,
      updatedBy: actor,
    });
    return this.getConnectorDetail(tenantId, id);
  }

  async publishConnector(
    tenantId: string,
    id: string,
    actor: string,
    changelog: string,
  ): Promise<ConnectorDetail> {
    const current = await this.#requireConnector(tenantId, id);
    if (!current.draft) {
      throw new AppError(400, "NO_DRAFT_TO_PUBLISH", "当前没有可发布的草稿");
    }
    validateConnectorDraft(current.draft);
    await this.#repo.publish({
      tenantId,
      connectorId: id,
      changelog,
      createdBy: actor,
    });
    return this.getConnectorDetail(tenantId, id);
  }

  async resetDraft(
    tenantId: string,
    id: string,
    actor: string,
  ): Promise<ConnectorDetail> {
    const updated = await this.#repo.resetDraft(tenantId, id, actor);
    if (!updated) {
      throw new AppError(404, "CONNECTOR_NOT_FOUND", "连接器不存在");
    }
    return this.getConnectorDetail(tenantId, id);
  }

  async deleteConnector(tenantId: string, id: string): Promise<void> {
    await this.#requireConnector(tenantId, id);
    const refCount = await this.#repo.countPlaybookReferences(tenantId, id);
    if (refCount > 0) {
      throw new AppError(
        409,
        "CONNECTOR_IN_USE",
        "连接器已被剧本版本引用，无法删除",
      );
    }
    await this.#repo.remove(tenantId, id);
  }

  async listGrants(
    tenantId: string,
    connectorId: string,
  ): Promise<ConnectorGrantItem[]> {
    await this.#requireConnector(tenantId, connectorId);
    const grants = await this.#repo.listGrants(tenantId, connectorId);
    return grants.map(toGrantItem);
  }

  async addGrant(
    tenantId: string,
    connectorId: string,
    actor: string,
    body: { subjectType?: unknown; subjectId?: unknown },
  ): Promise<ConnectorGrantItem> {
    await this.#requireConnector(tenantId, connectorId);
    const subjectType = assertGrantSubjectType(body.subjectType);
    const subjectId =
      typeof body.subjectId === "string" ? body.subjectId.trim() : "";
    if (!subjectId) {
      throw new AppError(400, "INVALID_SUBJECT_ID", "授权对象 ID 不能为空");
    }
    const grant = await this.#repo.addGrant({
      tenantId,
      connectorId,
      subjectType,
      subjectId,
      createdBy: actor,
    });
    return toGrantItem(grant);
  }

  async removeGrant(
    tenantId: string,
    connectorId: string,
    subjectTypeRaw: string,
    subjectId: string,
  ): Promise<void> {
    const subjectType: ConnectorGrantSubjectType =
      assertGrantSubjectType(subjectTypeRaw);
    const removed = await this.#repo.removeGrant(
      tenantId,
      connectorId,
      subjectType,
      subjectId,
    );
    if (!removed) {
      throw new AppError(404, "GRANT_NOT_FOUND", "授权记录不存在");
    }
  }

  async testConnector(
    tenantId: string,
    connectorId: string,
    body: { config?: unknown; params?: unknown },
  ): Promise<ConnectorTestResponse> {
    await this.#requireConnector(tenantId, connectorId);
    const config = validateHttpConnectorConfig(body.config);
    const params =
      body.params &&
      typeof body.params === "object" &&
      !Array.isArray(body.params)
        ? (body.params as Record<string, unknown>)
        : {};

    const startedAt = Date.now();
    if (!this.#runtimeExecutor) {
      return {
        ok: false,
        durationMs: 0,
        originCheck: "passed",
        message: "运行时队列调度器尚未配置",
      };
    }
    try {
      const resolvedVars = this.#variableService
        ? await this.#variableService.resolveForExecution(tenantId)
        : { variables: {}, secretValues: [] };
      const effectiveConfig = this.#variableService
        ? resolveConnectorVariables(config, resolvedVars.variables)
        : config;
      const result = await this.#runtimeExecutor.runConnectorTest(
        effectiveConfig,
        params,
      );
      if (resolvedVars.secretValues.length === 0) return result;
      return {
        ...result,
        ...(result.message
          ? {
              message: redactSecretValues(
                result.message,
                resolvedVars.secretValues,
              ),
            }
          : {}),
        ...(result.body !== undefined
          ? {
              body:
                typeof result.body === "string"
                  ? redactSecretValues(result.body, resolvedVars.secretValues)
                  : (() => {
                      try {
                        return JSON.parse(
                          redactSecretValues(
                            JSON.stringify(result.body),
                            resolvedVars.secretValues,
                          ),
                        );
                      } catch {
                        return result.body;
                      }
                    })(),
            }
          : {}),
      };
    } catch (err) {
      return {
        ok: false,
        durationMs: Date.now() - startedAt,
        originCheck: "passed",
        message: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async resolvePlaybookConnectors(
    tenantId: string,
    bindings: readonly PlaybookConnectorBinding[],
  ): Promise<ResolvedPlaybookConnector[]> {
    if (bindings.length === 0) return [];
    const uniqueVersionIds = [
      ...new Set(bindings.map((b) => b.connectorVersionId)),
    ];
    const versionEntries = await Promise.all(
      uniqueVersionIds.map(
        async (versionId) =>
          [
            versionId,
            await this.#repo.findVersionById(tenantId, versionId),
          ] as const,
      ),
    );
    const versionMap = new Map(versionEntries);

    const uniqueConnectorIds = [
      ...new Set(
        versionEntries
          .map(([, v]) => v?.connectorId)
          .filter((cid): cid is string => Boolean(cid)),
      ),
    ];
    const connectorEntries = await Promise.all(
      uniqueConnectorIds.map(
        async (connectorId) =>
          [
            connectorId,
            await this.#repo.findById(tenantId, connectorId),
          ] as const,
      ),
    );
    const connectorMap = new Map(connectorEntries);

    const resolvedVars = this.#variableService
      ? await this.#variableService.resolveForExecution(tenantId)
      : null;

    const resolved: ResolvedPlaybookConnector[] = [];
    for (const binding of bindings) {
      const version = versionMap.get(binding.connectorVersionId);
      if (!version) continue;
      const connector = connectorMap.get(version.connectorId);
      if (!connector || connector.status === "disabled") continue;
      resolved.push({
        alias: binding.alias,
        type: connector.type,
        config: resolvedVars
          ? resolveConnectorVariables(version.config, resolvedVars.variables)
          : version.config,
        schemas: version.schemas,
      });
    }
    return resolved;
  }

  async listPlaybookVersionBindings(
    tenantId: string,
    playbookVersionId: string,
  ): Promise<PlaybookConnectorBinding[]> {
    return this.#repo.listPlaybookVersionBindings(tenantId, playbookVersionId);
  }

  async validatePlaybookBindings(
    tenantId: string,
    bindings: readonly PlaybookConnectorBinding[],
    options: {
      readonly accessFilter?: {
        readonly userId: string;
        readonly roleIds: readonly string[];
      };
      readonly existingVersionIds?: ReadonlySet<string>;
    } = {},
  ): Promise<void> {
    const seenAliases = new Set<string>();
    for (const binding of bindings) {
      const alias =
        typeof binding.alias === "string" ? binding.alias.trim() : "";
      if (!alias) {
        throw new AppError(
          400,
          "INVALID_CONNECTOR_BINDING",
          "连接器别名不能为空",
        );
      }
      if (seenAliases.has(alias)) {
        throw new AppError(
          400,
          "DUPLICATE_CONNECTOR_ALIAS",
          `连接器别名重复：${alias}`,
        );
      }
      seenAliases.add(alias);

      const version = await this.#repo.findVersionById(
        tenantId,
        binding.connectorVersionId,
      );
      if (!version) {
        throw new AppError(
          400,
          "CONNECTOR_VERSION_NOT_FOUND",
          `连接器版本不存在或不属于当前租户：${alias}`,
        );
      }

      const alreadyBound = options.existingVersionIds?.has(version.id) ?? false;
      if (options.accessFilter && !alreadyBound) {
        const granted = await this.#repo.hasConnectorAccess(
          tenantId,
          version.connectorId,
          options.accessFilter.userId,
          options.accessFilter.roleIds,
        );
        if (!granted) {
          throw new AppError(
            403,
            "CONNECTOR_FORBIDDEN",
            `无权绑定该连接器：${alias}`,
          );
        }
      }
    }
  }

  async syncPlaybookVersionBindings(
    tenantId: string,
    playbookVersionId: string,
    bindings: readonly PlaybookConnectorBinding[],
  ): Promise<void> {
    const validated: Array<{ alias: string; connectorVersionId: string }> = [];
    for (const b of bindings) {
      const version = await this.#repo.findVersionById(
        tenantId,
        b.connectorVersionId,
      );
      if (!version) {
        throw new AppError(
          400,
          "CONNECTOR_VERSION_NOT_FOUND",
          `连接器版本不存在或不属于当前租户：${b.alias}`,
        );
      }
      validated.push({
        alias: b.alias,
        connectorVersionId: version.id,
      });
    }
    await this.#repo.replacePlaybookVersionBindings(
      tenantId,
      playbookVersionId,
      validated,
    );
  }
}
