import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import {
  type AdmissionGateStep,
  type AgentMessageItem,
  type ConfirmPlaybookStageRequest,
  type CreatePlaybookRequest,
  DEFAULT_PLAYBOOK_TIMEOUT_MS,
  DEFAULT_RUNTIME_MAX_TIMEOUT_MS,
  type ExternalCreatePlaybookRequest,
  type ExternalPlaybookDetail,
  type ExternalPlaybookDraft,
  type ExternalPlaybookSummary,
  type ExternalPublishPlaybookRequest,
  type ExternalTestPlaybookRequest,
  type ExternalUpdatePlaybookDraftRequest,
  type ListExternalExecutionsQuery,
  type ListPlaybooksQuery,
  type ModelRef,
  type PaginatedResult,
  type PlaybookAiMention,
  type PlaybookAiScope,
  type PlaybookConnectorBinding,
  type PlaybookDependencies,
  type PlaybookDependencyBinding,
  type PlaybookDesign,
  type PlaybookDetail,
  type PlaybookDevelop,
  type PlaybookDiagram,
  type PlaybookExecutionDetail,
  type PlaybookExecutionItem,
  type PlaybookExecutionLog,
  type PlaybookExecutionRequest,
  type PlaybookExecutionResult,
  type PlaybookExecutionSource,
  type PlaybookExecutionTerminalStatus,
  type PlaybookGateStage,
  type PlaybookIcon,
  type PlaybookInvocationAccepted,
  type PlaybookItem,
  type PlaybookModelBinding,
  type PlaybookRuntimeHealth,
  type PlaybookStagesMap,
  type PlaybookStatus,
  type PlaybookTest,
  type PlaybookTestCase,
  type PlaybookTestCaseResult,
  type PlaybookTestReport,
  type PlaybookVersionItem,
  type PublishPlaybookRequest,
  type ResolvedPlaybookDependency,
  type ResolvedPlaybookModel,
  type RunPlaybookTestRequest,
  type RuntimeExecutionEvent,
  type StaticCheckResult,
  type UpdatePlaybookDraftRequest,
  createEmptyStageGate,
  createPendingStages,
  formatPlaybookModelAlias,
  isPlaybookExecutionTerminal,
  resolveCurrentPlaybookStage,
} from "@pc/shared";
import {
  type AgentMessageRecord,
  type AgentMessageRepository,
  InMemoryAgentMessageRepository,
} from "../agent-message/repository.ts";
import type { ConnectorService } from "../connector/service.ts";
import { AppError } from "../errors.ts";
import type { ModelService } from "../model/service.ts";
import { redactPayload } from "../operation-log/redact.ts";
import type {
  PlaybookAiAssistant,
  PlaybookAiStreamCallbacks,
  PlaybookAiStreamResult,
} from "./ai-assistant.ts";
import { issuePlaybookCallbackToken } from "./callback-token.ts";
import type { PlaybookExecutionRepository } from "./execution-repository.ts";
import type {
  PlaybookRecord,
  PlaybookRepository,
  PlaybookVersionRecord,
} from "./repository.ts";
import type { PlaybookExecutionPool, PlaybookRunner } from "./runner.ts";
import { validateTestCasesAgainstSchemas } from "./schema-validator.ts";
import {
  type PlaybookStageSnapshot,
  applyStageConfirm,
  applyTestStageResult,
  buildAllPassedStages,
  cloneStages,
  findUnmetReleaseStages,
  resetStagesFrom,
} from "./stages.ts";
import { checkPlaybookSourceCode } from "./static-checker.ts";
import {
  DEFAULT_PLAYBOOK_CODE,
  DEFAULT_PLAYBOOK_SCHEMA,
  DEFAULT_PLAYBOOK_SOP,
  MAX_PLAYBOOK_CHANGELOG_LENGTH,
  normalizePagination,
  validateJsonObject,
  validatePlaybookCode,
  validatePlaybookDescription,
  validatePlaybookIcon,
  validatePlaybookName,
  validateTestCases,
} from "./validation.ts";

const AGENT_TARGET_PLAYBOOK = "playbook";

function createDefaultDesign(): PlaybookDesign {
  return {
    inputSchema: structuredClone(DEFAULT_PLAYBOOK_SCHEMA),
    outputSchema: structuredClone(DEFAULT_PLAYBOOK_SCHEMA),
    dependencies: {
      connectors: [],
      playbooks: [],
      models: [],
    },
  };
}

function createDefaultDevelop(): PlaybookDevelop {
  return { code: DEFAULT_PLAYBOOK_CODE };
}

function createDefaultTest(): PlaybookTest {
  return { cases: [], report: null };
}

function createEmptyEditableSnapshot(): PlaybookStageSnapshot & {
  stages: PlaybookStagesMap;
} {
  return {
    requirements: DEFAULT_PLAYBOOK_SOP,
    design: createDefaultDesign(),
    develop: createDefaultDevelop(),
    test: createDefaultTest(),
    stages: createPendingStages(),
  };
}

function toPlaybookItem(
  row: PlaybookRecord,
  activeVersion: { id: string; version: number } | null,
  draftVersion: PlaybookVersionRecord | null,
): PlaybookItem {
  const stages = draftVersion?.stages ?? createPendingStages();
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    description: row.description,
    icon: row.icon,
    status: row.status,
    activeVersionId: activeVersion?.id ?? null,
    activeVersion: activeVersion?.version ?? null,
    hasDraft: draftVersion !== null,
    currentStage: draftVersion
      ? resolveCurrentPlaybookStage(stages)
      : activeVersion
        ? "release"
        : "requirements",
    createdBy: row.createdBy,
    updatedBy: row.updatedBy,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toAiMessageItem(row: AgentMessageRecord): AgentMessageItem {
  return {
    id: row.id,
    targetType: row.targetType,
    targetId: row.targetId,
    scope: row.scope,
    role: row.role,
    content: row.content,
    ...(row.metadata ? { metadata: row.metadata } : {}),
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
  };
}

function toVersionItem(row: PlaybookVersionRecord): PlaybookVersionItem {
  return {
    id: row.id,
    status: row.status,
    version: row.version,
    requirements: row.requirements,
    design: row.design,
    develop: row.develop,
    test: row.test,
    stages: row.stages,
    changelog: row.changelog,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
    updatedBy: row.updatedBy,
    updatedAt: row.updatedAt.toISOString(),
  };
}

function resolveEditableVersion(
  draftVersion: PlaybookVersionRecord | null,
  activeVersion: PlaybookVersionRecord | null,
): PlaybookStageSnapshot & { stages: PlaybookStagesMap } {
  if (draftVersion) {
    return {
      requirements: draftVersion.requirements,
      design: draftVersion.design,
      develop: draftVersion.develop,
      test: draftVersion.test,
      stages: draftVersion.stages,
    };
  }
  if (activeVersion) {
    return {
      requirements: activeVersion.requirements,
      design: activeVersion.design,
      develop: activeVersion.develop,
      test: activeVersion.test,
      stages: activeVersion.stages,
    };
  }
  return createEmptyEditableSnapshot();
}

function toPlaybookDetail(
  row: PlaybookRecord,
  draftVersion: PlaybookVersionRecord | null,
  publishedVersions: PlaybookVersionRecord[],
): PlaybookDetail {
  const activeVersion = row.activeVersionId
    ? (publishedVersions.find((v) => v.id === row.activeVersionId) ?? null)
    : null;
  const editable = resolveEditableVersion(draftVersion, activeVersion);

  return {
    ...toPlaybookItem(
      row,
      activeVersion && activeVersion.version !== null
        ? { id: activeVersion.id, version: activeVersion.version }
        : null,
      draftVersion,
    ),
    requirements: editable.requirements,
    design: editable.design,
    develop: editable.develop,
    test: editable.test,
    stages: editable.stages,
    versions: publishedVersions.map(toVersionItem),
  };
}

export interface PlaybookCallbackOptions {
  readonly secret: string;
  readonly url: string;
  readonly llmUrl?: string;
}

function resolveLlmCallbackUrl(options: PlaybookCallbackOptions): string {
  if (options.llmUrl?.trim()) return options.llmUrl.trim();
  return options.url.replace(/\/invoke\/?$/, "/llm");
}

export class PlaybookService {
  readonly #repo: PlaybookRepository;
  readonly #aiAssistant?: PlaybookAiAssistant;
  readonly #runner?: PlaybookRunner;
  readonly #connectorService?: ConnectorService;
  readonly #executionRepo?: PlaybookExecutionRepository;
  readonly #callbackOptions?: PlaybookCallbackOptions;
  readonly #modelService?: ModelService;
  readonly #agentMessages: AgentMessageRepository;
  readonly #maxTimeoutMs: number;

  constructor(
    repo: PlaybookRepository,
    aiAssistant?: PlaybookAiAssistant,
    runner?: PlaybookRunner,
    connectorService?: ConnectorService,
    executionRepo?: PlaybookExecutionRepository,
    callbackOptions?: PlaybookCallbackOptions,
    modelService?: ModelService,
    options?: {
      readonly maxTimeoutMs?: number;
      readonly agentMessageRepository?: AgentMessageRepository;
    },
  ) {
    this.#repo = repo;
    this.#aiAssistant = aiAssistant;
    this.#runner = runner;
    this.#connectorService = connectorService;
    this.#executionRepo = executionRepo;
    this.#callbackOptions = callbackOptions;
    this.#modelService = modelService;
    this.#agentMessages =
      options?.agentMessageRepository ?? new InMemoryAgentMessageRepository();
    this.#maxTimeoutMs = Math.max(
      1_000,
      Math.trunc(options?.maxTimeoutMs ?? DEFAULT_RUNTIME_MAX_TIMEOUT_MS),
    );
    this.#runner?.setEventHandlers?.({
      onExecutionEvent: (event) => this.handleRuntimeEvent(event),
      onJobFailed: (invocationId, reason) =>
        this.handleRuntimeJobFailed(invocationId, reason),
    });
  }

  #requireRunner(): PlaybookRunner {
    if (!this.#runner) {
      throw new AppError(503, "RUNTIME_UNAVAILABLE", "剧本运行时服务尚未配置");
    }
    return this.#runner;
  }

  #requireExecutionRepo(): PlaybookExecutionRepository {
    if (!this.#executionRepo) {
      throw new AppError(
        503,
        "EXECUTION_STORE_UNAVAILABLE",
        "执行记录存储未启用",
      );
    }
    return this.#executionRepo;
  }

  async #resolveConnectors(
    tenantId: string,
    bindings: readonly PlaybookConnectorBinding[],
  ) {
    if (!this.#connectorService || bindings.length === 0) return undefined;
    return this.#connectorService.resolvePlaybookConnectors(tenantId, bindings);
  }

  async runtimeHealth(): Promise<PlaybookRuntimeHealth> {
    if (!this.#runner) {
      return {
        ok: false,
        mode: "queue",
        detail: "Playbook runner not configured",
      };
    }
    return this.#runner.healthCheck();
  }

  #requireAiAssistant(): PlaybookAiAssistant {
    if (!this.#aiAssistant) {
      throw new AppError(
        503,
        "AI_SERVICE_UNAVAILABLE",
        "AI 助手服务尚未启用，请检查模型配置",
      );
    }
    return this.#aiAssistant;
  }

  async #prepareCompactedContext(
    tenantId: string,
    playbookId: string,
    scope: PlaybookAiScope,
    options: {
      ai: PlaybookAiAssistant;
      model?: ModelRef | null;
      defaultModel?: ModelRef | null;
      abortSignal?: AbortSignal;
    },
    callbacks: PlaybookAiStreamCallbacks,
  ) {
    const allMessages = await this.#agentMessages.listMessages(
      tenantId,
      AGENT_TARGET_PLAYBOOK,
      playbookId,
      scope,
    );
    const existing = await this.#agentMessages.getSummary(
      tenantId,
      AGENT_TARGET_PLAYBOOK,
      playbookId,
      scope,
    );
    let uncovered = allMessages;
    if (existing) {
      const idx = allMessages.findIndex(
        (m) => m.id === existing.coveredUntilId,
      );
      if (idx !== -1) {
        uncovered = allMessages.slice(idx + 1);
      }
    }
    const res = await options.ai.maybeCompactHistory(
      tenantId,
      {
        model: options.model,
        defaultModel: options.defaultModel,
        existingSummary: existing?.summary ?? null,
        messages: uncovered,
        abortSignal: options.abortSignal,
      },
      callbacks,
    );
    if (res.compacted) {
      await this.#agentMessages.upsertSummary({
        tenantId,
        targetType: AGENT_TARGET_PLAYBOOK,
        targetId: playbookId,
        scope,
        summary: res.compacted.summary,
        coveredUntilId: res.compacted.coveredUntilId,
      });
    }
    return {
      history: res.tailMessages,
      summary: res.summary,
    };
  }

  async listPlaybooks(
    tenantId: string,
    query: ListPlaybooksQuery,
  ): Promise<PaginatedResult<PlaybookItem>> {
    const { page, pageSize } = normalizePagination(query.page, query.pageSize);
    const result = await this.#repo.listPage({
      tenantId,
      page,
      pageSize,
      keyword: query.keyword,
      status: query.status,
    });
    return {
      items: result.items.map((row) =>
        toPlaybookItem(row.playbook, row.activeVersion, row.draftVersion),
      ),
      total: result.total,
      page: result.page,
      pageSize: result.pageSize,
    };
  }

  async getPlaybookDetail(
    tenantId: string,
    id: string,
  ): Promise<PlaybookDetail> {
    const row = await this.#repo.findById(tenantId, id);
    if (!row) {
      throw new AppError(404, "PLAYBOOK_NOT_FOUND", "剧本不存在");
    }
    const [draftVersion, publishedVersions] = await Promise.all([
      this.#repo.findDraftVersion(tenantId, id),
      this.#repo.listPublishedVersions(tenantId, id),
    ]);
    return this.#buildEnrichedDetail(
      tenantId,
      row,
      draftVersion,
      publishedVersions,
    );
  }

  async #validatePlaybookBindings(
    tenantId: string,
    bindings: unknown,
  ): Promise<void> {
    if (!Array.isArray(bindings)) {
      throw new AppError(400, "INVALID_INPUT", "子剧本依赖必须是数组");
    }
    if (bindings.length > 50) {
      throw new AppError(400, "INVALID_INPUT", "子剧本依赖最多 50 个");
    }
    const seenAliases = new Set<string>();
    const versionIds: string[] = [];
    for (const item of bindings) {
      if (!item || typeof item !== "object") {
        throw new AppError(400, "INVALID_INPUT", "子剧本依赖项格式无效");
      }
      const b = item as Partial<PlaybookDependencyBinding>;
      const alias = typeof b.alias === "string" ? b.alias.trim() : "";
      if (!alias || alias.length > 64) {
        throw new AppError(
          400,
          "INVALID_INPUT",
          "子剧本别名长度需在 1-64 之间",
        );
      }
      if (seenAliases.has(alias)) {
        throw new AppError(400, "INVALID_INPUT", `子剧本别名重复：${alias}`);
      }
      seenAliases.add(alias);
      if (
        typeof b.playbookId !== "string" ||
        !b.playbookId.trim() ||
        typeof b.playbookVersionId !== "string" ||
        !b.playbookVersionId.trim()
      ) {
        throw new AppError(400, "INVALID_INPUT", "子剧本依赖缺少有效 ID");
      }
      versionIds.push(b.playbookVersionId);
    }
    if (versionIds.length > 0) {
      const found = await this.#repo.listBindingMetaByVersionIds(
        tenantId,
        versionIds,
      );
      const foundSet = new Set(found.map((m) => m.playbookVersionId));
      for (const vid of versionIds) {
        if (!foundSet.has(vid)) {
          throw new AppError(
            400,
            "INVALID_INPUT",
            "子剧本依赖版本不存在或不属于当前租户",
          );
        }
      }
    }
  }

  async #enrichPlaybookBindings(
    tenantId: string,
    bindings: PlaybookDependencyBinding[],
  ): Promise<PlaybookDependencyBinding[]> {
    if (bindings.length === 0) return [];
    const missingIds = [
      ...new Set(
        bindings
          .filter(
            (b) =>
              !b.playbookName ||
              !b.playbookCode ||
              b.playbookVersion === undefined,
          )
          .map((b) => b.playbookVersionId),
      ),
    ];
    if (missingIds.length === 0) return bindings;

    const metaRows = await this.#repo.listBindingMetaByVersionIds(
      tenantId,
      missingIds,
    );
    const metaMap = new Map(metaRows.map((m) => [m.playbookVersionId, m]));
    return bindings.map((b) => {
      const meta = metaMap.get(b.playbookVersionId);
      if (!meta) return b;
      return {
        ...b,
        playbookCode: b.playbookCode ?? meta.playbookCode,
        playbookName: b.playbookName ?? meta.playbookName,
        playbookVersion: b.playbookVersion ?? meta.playbookVersion,
      };
    });
  }

  async #validateModelBindings(
    tenantId: string,
    bindings: unknown,
  ): Promise<PlaybookModelBinding[]> {
    if (!Array.isArray(bindings)) {
      throw new AppError(400, "INVALID_INPUT", "模型依赖必须是数组");
    }
    if (bindings.length > 50) {
      throw new AppError(400, "INVALID_INPUT", "模型依赖最多 50 个");
    }
    const normalized: PlaybookModelBinding[] = [];
    const seenAliases = new Set<string>();
    const providerIds: string[] = [];

    for (const item of bindings) {
      if (!item || typeof item !== "object") {
        throw new AppError(400, "INVALID_INPUT", "模型依赖项格式无效");
      }
      const b = item as Partial<PlaybookModelBinding>;
      const providerId =
        typeof b.providerId === "string" ? b.providerId.trim() : "";
      const modelId = typeof b.modelId === "string" ? b.modelId.trim() : "";
      if (!providerId || !modelId) {
        throw new AppError(
          400,
          "INVALID_INPUT",
          "模型依赖缺少有效的 providerId 或 modelId",
        );
      }
      providerIds.push(providerId);
      normalized.push({
        alias: typeof b.alias === "string" ? b.alias.trim() : "",
        providerId,
        modelId,
        ...(b.providerCode ? { providerCode: b.providerCode } : {}),
        ...(b.providerName ? { providerName: b.providerName } : {}),
        ...(b.modelName ? { modelName: b.modelName } : {}),
      });
    }

    if (normalized.length === 0) return [];

    if (this.#modelService) {
      const providers = await this.#modelService.listProvidersByIds(
        tenantId,
        providerIds,
      );
      const providerMap = new Map(providers.map((p) => [p.id, p]));
      for (const b of normalized) {
        const provider = providerMap.get(b.providerId);
        if (!provider) {
          throw new AppError(
            400,
            "INVALID_INPUT",
            "模型依赖的供应商不存在或不属于当前租户",
          );
        }
        const model = provider.models.find((m) => m.id === b.modelId);
        if (!model) {
          throw new AppError(
            400,
            "INVALID_INPUT",
            `模型 "${b.modelId}" 不存在于供应商 "${provider.name}"`,
          );
        }
        if (model.type !== "chat") {
          throw new AppError(
            400,
            "INVALID_INPUT",
            `模型 "${b.modelId}" 类型为 ${model.type}，目前仅支持 chat 模型`,
          );
        }
        b.alias = formatPlaybookModelAlias(model.id, provider.code);
        b.providerCode = provider.code;
        b.providerName = provider.name;
        b.modelName = model.name;
      }
    }

    for (const b of normalized) {
      if (!b.alias || b.alias.length > 200) {
        throw new AppError(
          400,
          "INVALID_INPUT",
          "模型调用标识 alias 长度需在 1-200 之间",
        );
      }
      if (seenAliases.has(b.alias)) {
        throw new AppError(400, "INVALID_INPUT", `模型依赖重复：${b.alias}`);
      }
      seenAliases.add(b.alias);
    }

    return normalized;
  }

  async #enrichModelBindings(
    tenantId: string,
    bindings: PlaybookModelBinding[],
  ): Promise<PlaybookModelBinding[]> {
    if (!this.#modelService || bindings.length === 0) return bindings;
    const missingIds = [
      ...new Set(
        bindings
          .filter((b) => !b.providerCode || !b.providerName || !b.modelName)
          .map((b) => b.providerId),
      ),
    ];
    if (missingIds.length === 0) return bindings;

    const providers = await this.#modelService.listProvidersByIds(
      tenantId,
      missingIds,
    );
    const providerMap = new Map(providers.map((p) => [p.id, p]));
    return bindings.map((b) => {
      const provider = providerMap.get(b.providerId);
      if (!provider) return b;
      const model = provider.models.find((m) => m.id === b.modelId);
      return {
        ...b,
        providerCode: b.providerCode ?? provider.code,
        providerName: b.providerName ?? provider.name,
        modelName: b.modelName ?? model?.name ?? b.modelId,
      };
    });
  }

  async createPlaybook(
    tenantId: string,
    actorUsername: string,
    payload: CreatePlaybookRequest,
  ): Promise<PlaybookDetail> {
    const code = validatePlaybookCode(payload.code);
    const name = validatePlaybookName(payload.name);
    const description = validatePlaybookDescription(payload.description);
    const icon = validatePlaybookIcon(payload.icon);

    const existing = await this.#repo.findByCode(tenantId, code);
    if (existing) {
      throw new AppError(409, "PLAYBOOK_CODE_EXISTS", "剧本唯一标识已存在");
    }

    const initialDraft = createEmptyEditableSnapshot();
    const { playbook, draft } = await this.#repo.create({
      tenantId,
      code,
      name,
      description,
      icon,
      initialDraft,
      createdBy: actorUsername,
    });
    return toPlaybookDetail(playbook, draft, []);
  }

  async updateDraft(
    tenantId: string,
    id: string,
    actorUsername: string,
    payload: UpdatePlaybookDraftRequest,
    connectorAccessFilter?: {
      readonly userId: string;
      readonly roleIds: readonly string[];
    },
  ): Promise<PlaybookDetail> {
    const current = await this.#repo.findById(tenantId, id);
    if (!current) {
      throw new AppError(404, "PLAYBOOK_NOT_FOUND", "剧本不存在");
    }

    const name =
      payload.name !== undefined
        ? validatePlaybookName(payload.name)
        : undefined;
    const description =
      payload.description !== undefined
        ? validatePlaybookDescription(payload.description)
        : undefined;
    const icon =
      payload.icon !== undefined
        ? validatePlaybookIcon(payload.icon)
        : undefined;

    if (name !== undefined || description !== undefined || icon !== undefined) {
      await this.#repo.updateMeta(tenantId, id, {
        name,
        description,
        icon,
        updatedBy: actorUsername,
      });
    }

    if (
      payload.requirements !== undefined &&
      typeof payload.requirements !== "string"
    ) {
      throw new AppError(400, "INVALID_INPUT", "需求文档必须是字符串");
    }
    if (
      payload.develop?.code !== undefined &&
      typeof payload.develop.code !== "string"
    ) {
      throw new AppError(400, "INVALID_INPUT", "代码必须是字符串");
    }

    const nextInputSchema =
      payload.design?.inputSchema !== undefined
        ? validateJsonObject(
            payload.design.inputSchema,
            "INVALID_INPUT_SCHEMA",
            "输入 Schema ",
          )
        : undefined;
    const nextOutputSchema =
      payload.design?.outputSchema !== undefined
        ? validateJsonObject(
            payload.design.outputSchema,
            "INVALID_OUTPUT_SCHEMA",
            "输出 Schema ",
          )
        : undefined;
    const nextTestCases =
      payload.testCases !== undefined
        ? validateTestCases(payload.testCases)
        : undefined;

    const hasStageContentChange =
      payload.requirements !== undefined ||
      payload.design !== undefined ||
      payload.develop !== undefined ||
      nextTestCases !== undefined;

    if (hasStageContentChange) {
      const [existingDraft, activeVersion] = await Promise.all([
        this.#repo.findDraftVersion(tenantId, id),
        this.#repo.findActiveVersion(tenantId, id),
      ]);
      const base = resolveEditableVersion(existingDraft, activeVersion);

      const baseConnectors =
        !existingDraft && activeVersion && this.#connectorService
          ? await this.#connectorService.listPlaybookVersionBindings(
              tenantId,
              activeVersion.id,
            )
          : (base.design.dependencies?.connectors ?? []);
      const basePlaybooks =
        !existingDraft && activeVersion
          ? await this.#enrichPlaybookBindings(
              tenantId,
              activeVersion.design.dependencies?.playbooks ?? [],
            )
          : (base.design.dependencies?.playbooks ?? []);
      const baseModels =
        !existingDraft && activeVersion
          ? await this.#enrichModelBindings(
              tenantId,
              activeVersion.design.dependencies?.models ?? [],
            )
          : (base.design.dependencies?.models ?? []);

      const incomingDeps = payload.design?.dependencies;
      if (incomingDeps?.connectors !== undefined && this.#connectorService) {
        const existingVersionIds = new Set(
          baseConnectors.map((b) => b.connectorVersionId),
        );
        await this.#connectorService.validatePlaybookBindings(
          tenantId,
          incomingDeps.connectors,
          {
            accessFilter: connectorAccessFilter,
            existingVersionIds,
          },
        );
      }
      if (incomingDeps?.playbooks !== undefined) {
        await this.#validatePlaybookBindings(tenantId, incomingDeps.playbooks);
      }
      const validatedModels =
        incomingDeps?.models !== undefined
          ? await this.#validateModelBindings(tenantId, incomingDeps.models)
          : undefined;

      const candidateRequirements = payload.requirements ?? base.requirements;
      const candidateDiagram =
        payload.design?.diagram !== undefined
          ? payload.design.diagram
          : base.design.diagram;
      const candidateDesign: PlaybookDesign = {
        inputSchema: nextInputSchema ?? base.design.inputSchema,
        outputSchema: nextOutputSchema ?? base.design.outputSchema,
        dependencies: {
          connectors: incomingDeps?.connectors ?? baseConnectors,
          playbooks: incomingDeps?.playbooks ?? basePlaybooks,
          models: validatedModels ?? baseModels,
        },
        ...(candidateDiagram !== undefined
          ? { diagram: candidateDiagram }
          : {}),
      };
      const candidateDevelop: PlaybookDevelop = {
        code: payload.develop?.code ?? base.develop.code,
      };
      const candidateCases = nextTestCases ?? base.test.cases;

      const normalizedBaseDesign: PlaybookDesign = {
        inputSchema: base.design.inputSchema,
        outputSchema: base.design.outputSchema,
        dependencies: {
          connectors: baseConnectors,
          playbooks: basePlaybooks,
          models: baseModels,
        },
        ...(base.design.diagram !== undefined
          ? { diagram: base.design.diagram }
          : {}),
      };

      const requirementsChanged = candidateRequirements !== base.requirements;
      const designChanged = !isDeepStrictEqual(
        candidateDesign,
        normalizedBaseDesign,
      );
      const developChanged = candidateDevelop.code !== base.develop.code;
      const testCasesChanged = !isDeepStrictEqual(
        candidateCases,
        base.test.cases,
      );

      let earliestChanged: PlaybookGateStage | null = null;
      if (requirementsChanged) earliestChanged = "requirements";
      else if (designChanged) earliestChanged = "design";
      else if (developChanged) earliestChanged = "develop";
      else if (testCasesChanged) earliestChanged = "test";

      if (existingDraft || earliestChanged !== null) {
        const nextStages = earliestChanged
          ? resetStagesFrom(base.stages, earliestChanged)
          : base.stages;
        const nextTest: PlaybookTest = {
          cases: candidateCases,
          report: earliestChanged ? null : base.test.report,
        };
        await this.#repo.upsertDraft(tenantId, id, {
          requirements: candidateRequirements,
          design: candidateDesign,
          develop: candidateDevelop,
          test: nextTest,
          stages: nextStages,
          updatedBy: actorUsername,
        });
      }
    }

    return this.getPlaybookDetail(tenantId, id);
  }

  async confirmStage(
    tenantId: string,
    id: string,
    stage: Exclude<PlaybookGateStage, "test">,
    actorUsername: string,
    payload?: ConfirmPlaybookStageRequest,
    connectorAccessFilter?: {
      readonly userId: string;
      readonly roleIds: readonly string[];
    },
  ): Promise<PlaybookDetail> {
    if (
      payload &&
      (payload.requirements !== undefined ||
        payload.design !== undefined ||
        payload.develop !== undefined)
    ) {
      await this.updateDraft(
        tenantId,
        id,
        actorUsername,
        {
          requirements: payload.requirements,
          design: payload.design,
          develop: payload.develop,
        },
        connectorAccessFilter,
      );
    }

    const current = await this.#repo.findById(tenantId, id);
    if (!current) {
      throw new AppError(404, "PLAYBOOK_NOT_FOUND", "剧本不存在");
    }
    const [existingDraft, activeVersion] = await Promise.all([
      this.#repo.findDraftVersion(tenantId, id),
      this.#repo.findActiveVersion(tenantId, id),
    ]);
    const base = resolveEditableVersion(existingDraft, activeVersion);

    if (stage === "develop") {
      const codeCheck = checkPlaybookSourceCode(
        base.develop.code,
        base.design.inputSchema,
        base.design.outputSchema,
      );
      if (!codeCheck.ok) {
        throw new AppError(
          400,
          "STATIC_CHECK_FAILED",
          codeCheck.issues.find((i) => i.severity === "error")?.message ??
            "静态检查未通过，无法确认开发阶段",
        );
      }
    }

    const nextStages = applyStageConfirm(
      base.stages,
      stage,
      base,
      actorUsername,
    );
    await this.#repo.upsertDraft(tenantId, id, {
      requirements: base.requirements,
      design: base.design,
      develop: base.develop,
      test: base.test,
      stages: nextStages,
      updatedBy: actorUsername,
    });

    return this.getPlaybookDetail(tenantId, id);
  }

  async #buildEnrichedDetail(
    tenantId: string,
    row: PlaybookRecord,
    draftVersion: PlaybookVersionRecord | null,
    publishedVersions: PlaybookVersionRecord[],
  ): Promise<PlaybookDetail> {
    const detail = toPlaybookDetail(row, draftVersion, publishedVersions);
    const connectorService = this.#connectorService;

    if (detail.versions.length > 0) {
      detail.versions = await Promise.all(
        detail.versions.map(async (v) => ({
          ...v,
          design: {
            ...v.design,
            dependencies: {
              connectors: connectorService
                ? await connectorService.listPlaybookVersionBindings(
                    tenantId,
                    v.id,
                  )
                : (v.design.dependencies?.connectors ?? []),
              playbooks: await this.#enrichPlaybookBindings(
                tenantId,
                v.design.dependencies?.playbooks ?? [],
              ),
              models: await this.#enrichModelBindings(
                tenantId,
                v.design.dependencies?.models ?? [],
              ),
            },
          },
        })),
      );
    }

    if (!draftVersion && row.activeVersionId) {
      const activeDetail = detail.versions.find(
        (v) => v.id === row.activeVersionId,
      );
      if (activeDetail) {
        detail.design = activeDetail.design;
      }
    } else if (draftVersion) {
      detail.design = {
        ...detail.design,
        dependencies: {
          connectors: detail.design.dependencies?.connectors ?? [],
          playbooks: await this.#enrichPlaybookBindings(
            tenantId,
            detail.design.dependencies?.playbooks ?? [],
          ),
          models: await this.#enrichModelBindings(
            tenantId,
            detail.design.dependencies?.models ?? [],
          ),
        },
      };
    }

    return detail;
  }

  async publishPlaybook(
    tenantId: string,
    id: string,
    actorUsername: string,
    payload: PublishPlaybookRequest,
    connectorAccessFilter?: {
      readonly userId: string;
      readonly roleIds: readonly string[];
    },
  ): Promise<PlaybookDetail> {
    const current = await this.#repo.findById(tenantId, id);
    if (!current) {
      throw new AppError(404, "PLAYBOOK_NOT_FOUND", "剧本不存在");
    }
    const [draftVersion, active] = await Promise.all([
      this.#repo.findDraftVersion(tenantId, id),
      this.#repo.findActiveVersion(tenantId, id),
    ]);
    if (!draftVersion) {
      throw new AppError(409, "NO_DRAFT_TO_PUBLISH", "当前没有可发布的草稿");
    }

    const unmetStages = findUnmetReleaseStages(
      draftVersion.stages,
      draftVersion,
    );
    if (unmetStages.length > 0) {
      throw new AppError(
        409,
        "PLAYBOOK_STAGE_GATE_NOT_MET",
        `以下阶段尚未通过验证，无法发布：${unmetStages.join("、")}`,
      );
    }

    const activeConnectors =
      active && this.#connectorService
        ? await this.#connectorService.listPlaybookVersionBindings(
            tenantId,
            active.id,
          )
        : [];
    const publishedConnectors =
      draftVersion.design.dependencies?.connectors ?? [];

    if (this.#connectorService && publishedConnectors.length > 0) {
      await this.#connectorService.validatePlaybookBindings(
        tenantId,
        publishedConnectors,
        {
          accessFilter: connectorAccessFilter,
          existingVersionIds: new Set(
            activeConnectors.map((b) => b.connectorVersionId),
          ),
        },
      );
    }

    const changelog =
      typeof payload.changelog === "string"
        ? payload.changelog.trim().slice(0, MAX_PLAYBOOK_CHANGELOG_LENGTH)
        : "";

    const finalStages = buildAllPassedStages(draftVersion, actorUsername);
    const result = await this.#repo.publishDraft({
      tenantId,
      playbookId: id,
      changelog,
      stages: finalStages,
      publishedBy: actorUsername,
    });
    if (!result) {
      throw new AppError(404, "PLAYBOOK_NOT_FOUND", "剧本不存在");
    }
    if (this.#connectorService && publishedConnectors.length > 0) {
      await this.#connectorService.syncPlaybookVersionBindings(
        tenantId,
        result.version.id,
        publishedConnectors,
      );
    }
    return this.getPlaybookDetail(tenantId, id);
  }

  #runStaticAndSchemaCheck(
    code: string,
    inputSchema: Record<string, unknown>,
    outputSchema: Record<string, unknown>,
    testCases: PlaybookTestCase[],
  ): StaticCheckResult {
    const codeCheck = checkPlaybookSourceCode(code, inputSchema, outputSchema);
    const schemaIssues = validateTestCasesAgainstSchemas(
      testCases,
      inputSchema,
      outputSchema,
    );
    const issues = [...codeCheck.issues, ...schemaIssues];
    return {
      ok: !issues.some((i) => i.severity === "error"),
      issues,
    };
  }

  async checkDraft(
    tenantId: string,
    id: string,
    override?: RunPlaybookTestRequest,
  ): Promise<StaticCheckResult> {
    const current = await this.#repo.findById(tenantId, id);
    if (!current) {
      throw new AppError(404, "PLAYBOOK_NOT_FOUND", "剧本不存在");
    }
    const [draftVersion, active] = await Promise.all([
      this.#repo.findDraftVersion(tenantId, id),
      this.#repo.findActiveVersion(tenantId, id),
    ]);
    const base = resolveEditableVersion(draftVersion, active);
    return this.#runStaticAndSchemaCheck(
      override?.code ?? base.develop.code,
      override?.inputSchema ?? base.design.inputSchema,
      override?.outputSchema ?? base.design.outputSchema,
      override?.testCases ?? base.test.cases,
    );
  }

  async listAiMessages(
    tenantId: string,
    id: string,
    scope: PlaybookAiScope,
  ): Promise<AgentMessageItem[]> {
    const current = await this.#repo.findById(tenantId, id);
    if (!current) {
      throw new AppError(404, "PLAYBOOK_NOT_FOUND", "剧本不存在");
    }
    const rows = await this.#agentMessages.listMessages(
      tenantId,
      AGENT_TARGET_PLAYBOOK,
      id,
      scope,
    );
    return rows.slice(-50).map(toAiMessageItem);
  }

  async clearAiMessages(
    tenantId: string,
    id: string,
    scope: PlaybookAiScope,
  ): Promise<void> {
    const current = await this.#repo.findById(tenantId, id);
    if (!current) {
      throw new AppError(404, "PLAYBOOK_NOT_FOUND", "剧本不存在");
    }
    await this.#agentMessages.clearMessages(
      tenantId,
      AGENT_TARGET_PLAYBOOK,
      id,
      scope,
    );
  }

  async aiRequirements(
    tenantId: string,
    id: string,
    actorUsername: string,
    payload: {
      mode: "draft" | "refine";
      requirements?: string;
      instruction: string;
      selectedText?: string;
      startLine?: number;
      endLine?: number;
      model?: ModelRef | null;
    },
  ): Promise<{ content: string; model: ModelRef }> {
    const ai = this.#requireAiAssistant();
    const current = await this.#repo.findById(tenantId, id);
    if (!current) {
      throw new AppError(404, "PLAYBOOK_NOT_FOUND", "剧本不存在");
    }
    const [draftVersion, active] = await Promise.all([
      this.#repo.findDraftVersion(tenantId, id),
      this.#repo.findActiveVersion(tenantId, id),
    ]);
    const base = resolveEditableVersion(draftVersion, active);
    const history = (
      await this.#agentMessages.listMessages(
        tenantId,
        AGENT_TARGET_PLAYBOOK,
        id,
        "requirements",
      )
    ).slice(-10);

    const result = await ai.draftOrRefineSop(tenantId, {
      mode: payload.mode,
      sop: payload.requirements ?? base.requirements,
      instruction: payload.instruction,
      selectedText: payload.selectedText,
      startLine: payload.startLine,
      endLine: payload.endLine,
      history,
      model: payload.model,
    });

    await this.#agentMessages.appendMessage({
      tenantId,
      targetType: AGENT_TARGET_PLAYBOOK,
      targetId: id,
      scope: "requirements",
      role: "user",
      content: payload.instruction,
      createdBy: actorUsername,
    });
    await this.#agentMessages.appendMessage({
      tenantId,
      targetType: AGENT_TARGET_PLAYBOOK,
      targetId: id,
      scope: "requirements",
      role: "assistant",
      content: result.content,
      createdBy: actorUsername,
    });

    return result;
  }

  async #resolveMentionsBlock(
    tenantId: string,
    mentions: readonly PlaybookAiMention[] | undefined,
    connectorAccessFilter?: { userId: string; roleIds: readonly string[] },
  ): Promise<string> {
    if (!mentions || mentions.length === 0) return "";
    const lines: string[] = [];
    const seen = new Set<string>();
    for (const m of mentions.slice(0, 20)) {
      const key = `${m.kind}:${m.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (m.kind === "connector" && this.#connectorService) {
        try {
          if (connectorAccessFilter) {
            const allowed = await this.#connectorService.listConnectors(
              tenantId,
              {
                keyword: m.code,
                status: "enabled",
                page: 1,
                pageSize: 20,
                accessFilter: connectorAccessFilter,
              },
            );
            if (!allowed.items.some((item) => item.id === m.id)) continue;
          }
          const detail = await this.#connectorService.getConnectorDetail(
            tenantId,
            m.id,
          );
          const activeVer = detail.versions.find(
            (v) => v.id === detail.activeVersionId,
          );
          lines.push(
            `- 连接器「${detail.name}」（code: ${detail.code}${activeVer ? `，v${activeVer.version}` : ""}）：描述=${detail.description || "无"}；schemas=${JSON.stringify(activeVer?.schemas ?? null)}`,
          );
        } catch {
          // Ignore deleted or inaccessible connector mention
        }
      } else if (m.kind === "playbook") {
        const pb = await this.#repo.findById(tenantId, m.id);
        if (!pb || pb.status !== "published" || !pb.activeVersionId) continue;
        const activeVer = await this.#repo.findVersionById(
          tenantId,
          pb.id,
          pb.activeVersionId,
        );
        lines.push(
          `- 子剧本「${pb.name}」（code: ${pb.code}${activeVer ? `，v${activeVer.version}` : ""}）：描述=${pb.description || "无"}；inputSchema=${JSON.stringify(activeVer?.design.inputSchema ?? null)}；outputSchema=${JSON.stringify(activeVer?.design.outputSchema ?? null)}`,
        );
      } else if (
        m.kind === "model" &&
        this.#modelService &&
        m.providerId &&
        m.modelId
      ) {
        const [provider] = await this.#modelService.listProvidersByIds(
          tenantId,
          [m.providerId],
        );
        if (!provider || !provider.enabled) continue;
        const model = provider.models.find(
          (item) =>
            item.id === m.modelId && item.enabled && item.type === "chat",
        );
        if (!model) continue;
        const ref = formatPlaybookModelAlias(model.id, provider.code);
        lines.push(
          `- 模型「${model.name}」（ref: ${ref}，供应商：${provider.name} / ${provider.code}）：描述=${model.metadata?.description || "无"}；调用方式：ctx.model("${ref}").chat({ prompt, system?, outputSchema? })`,
        );
      }
    }
    if (lines.length === 0) return "";
    return `用户通过 @ 引用的资源上下文：\n${lines.join("\n")}\n\n`;
  }

  async aiRequirementsStream(
    tenantId: string,
    id: string,
    actorUsername: string,
    payload: {
      requirements?: string;
      instruction: string;
      mentions?: PlaybookAiMention[];
      connectorAccessFilter?: {
        userId: string;
        roleIds: readonly string[];
      };
      selectedText?: string;
      startLine?: number;
      endLine?: number;
      model?: ModelRef | null;
      abortSignal?: AbortSignal;
    },
    callbacks: PlaybookAiStreamCallbacks,
  ): Promise<PlaybookAiStreamResult> {
    const ai = this.#requireAiAssistant();
    const current = await this.#repo.findById(tenantId, id);
    if (!current) {
      throw new AppError(404, "PLAYBOOK_NOT_FOUND", "剧本不存在");
    }
    const [draftVersion, active] = await Promise.all([
      this.#repo.findDraftVersion(tenantId, id),
      this.#repo.findActiveVersion(tenantId, id),
    ]);
    const base = resolveEditableVersion(draftVersion, active);
    const ctx = await this.#prepareCompactedContext(
      tenantId,
      id,
      "requirements",
      {
        ai,
        model: payload.model,
        abortSignal: payload.abortSignal,
      },
      callbacks,
    );

    const mentionsPrefix = await this.#resolveMentionsBlock(
      tenantId,
      payload.mentions,
      payload.connectorAccessFilter,
    );
    const result = await ai.streamRequirementsChat(
      tenantId,
      {
        sop: payload.requirements ?? base.requirements,
        instruction: `${mentionsPrefix}${payload.instruction}`,
        selectedText: payload.selectedText,
        startLine: payload.startLine,
        endLine: payload.endLine,
        history: ctx.history,
        summary: ctx.summary,
        model: payload.model,
        abortSignal: payload.abortSignal,
      },
      callbacks,
    );

    if (!payload.abortSignal?.aborted) {
      await this.#agentMessages.appendMessage({
        tenantId,
        targetType: AGENT_TARGET_PLAYBOOK,
        targetId: id,
        scope: "requirements",
        role: "user",
        content: payload.instruction,
        createdBy: actorUsername,
      });
      await this.#agentMessages.appendMessage({
        tenantId,
        targetType: AGENT_TARGET_PLAYBOOK,
        targetId: id,
        scope: "requirements",
        role: "assistant",
        content: result.replyText,
        metadata: result.metadata,
        createdBy: actorUsername,
      });
    }

    return result;
  }

  async aiGenerateDiagram(
    tenantId: string,
    id: string,
    payload: { requirements?: string; model?: ModelRef | null },
  ): Promise<{
    diagram: PlaybookDiagram;
    model: ModelRef;
  }> {
    const ai = this.#requireAiAssistant();
    const current = await this.#repo.findById(tenantId, id);
    if (!current) {
      throw new AppError(404, "PLAYBOOK_NOT_FOUND", "剧本不存在");
    }
    const [draftVersion, active] = await Promise.all([
      this.#repo.findDraftVersion(tenantId, id),
      this.#repo.findActiveVersion(tenantId, id),
    ]);
    const base = resolveEditableVersion(draftVersion, active);
    return ai.generateDiagram(tenantId, {
      sop: payload.requirements ?? base.requirements,
      model: payload.model,
    });
  }

  async aiGenerateDesign(
    tenantId: string,
    id: string,
    payload: { requirements?: string; model?: ModelRef | null },
  ): Promise<{
    inputSchema: Record<string, unknown>;
    outputSchema: Record<string, unknown>;
    testCases: PlaybookTestCase[];
    diagram: PlaybookDiagram | null;
    model: ModelRef;
  }> {
    const ai = this.#requireAiAssistant();
    const current = await this.#repo.findById(tenantId, id);
    if (!current) {
      throw new AppError(404, "PLAYBOOK_NOT_FOUND", "剧本不存在");
    }
    const [draftVersion, active] = await Promise.all([
      this.#repo.findDraftVersion(tenantId, id),
      this.#repo.findActiveVersion(tenantId, id),
    ]);
    const base = resolveEditableVersion(draftVersion, active);
    return ai.generateDesign(tenantId, {
      sop: payload.requirements ?? base.requirements,
      model: payload.model,
    });
  }

  async aiExtractSchemas(
    tenantId: string,
    id: string,
    payload: { requirements?: string; model?: ModelRef | null },
  ): Promise<{
    inputSchema: Record<string, unknown>;
    outputSchema: Record<string, unknown>;
    model: ModelRef;
  }> {
    const ai = this.#requireAiAssistant();
    const current = await this.#repo.findById(tenantId, id);
    if (!current) {
      throw new AppError(404, "PLAYBOOK_NOT_FOUND", "剧本不存在");
    }
    const [draftVersion, active] = await Promise.all([
      this.#repo.findDraftVersion(tenantId, id),
      this.#repo.findActiveVersion(tenantId, id),
    ]);
    const base = resolveEditableVersion(draftVersion, active);
    return ai.extractSchemasFromRequirements(tenantId, {
      sop: payload.requirements ?? base.requirements,
      model: payload.model,
    });
  }

  async aiDesignStream(
    tenantId: string,
    id: string,
    actorUsername: string,
    payload: {
      requirements?: string;
      inputSchema?: Record<string, unknown>;
      outputSchema?: Record<string, unknown>;
      instruction: string;
      mentions?: PlaybookAiMention[];
      model?: ModelRef | null;
      connectorAccessFilter?: {
        userId: string;
        roleIds: readonly string[];
      };
      abortSignal?: AbortSignal;
    },
    callbacks: PlaybookAiStreamCallbacks,
  ): Promise<PlaybookAiStreamResult> {
    const ai = this.#requireAiAssistant();
    const current = await this.#repo.findById(tenantId, id);
    if (!current) {
      throw new AppError(404, "PLAYBOOK_NOT_FOUND", "剧本不存在");
    }
    const [draftVersion, active] = await Promise.all([
      this.#repo.findDraftVersion(tenantId, id),
      this.#repo.findActiveVersion(tenantId, id),
    ]);
    const base = resolveEditableVersion(draftVersion, active);
    const ctx = await this.#prepareCompactedContext(
      tenantId,
      id,
      "design",
      {
        ai,
        model: payload.model,
        abortSignal: payload.abortSignal,
      },
      callbacks,
    );

    const availableConnectors = this.#connectorService
      ? (
          await this.#connectorService.listConnectors(tenantId, {
            status: "enabled",
            page: 1,
            pageSize: 100,
            ...(payload.connectorAccessFilter
              ? { accessFilter: payload.connectorAccessFilter }
              : {}),
          })
        ).items
          .filter(
            (
              c,
            ): c is typeof c & {
              activeVersionId: string;
              activeVersion: number;
            } => c.activeVersionId !== null && c.activeVersion !== null,
          )
          .map((c) => ({
            id: c.id,
            code: c.code,
            name: c.name,
            description: c.description,
            activeVersionId: c.activeVersionId,
            activeVersion: c.activeVersion,
            type: c.type,
          }))
      : [];

    const publishedPlaybooksPage = await this.#repo.listPage({
      tenantId,
      status: "published",
      page: 1,
      pageSize: 100,
    });
    const availablePlaybooks = (
      await Promise.all(
        publishedPlaybooksPage.items.map(async (item) => {
          if (!item.activeVersion) return null;
          const ver = await this.#repo.findVersionById(
            tenantId,
            item.playbook.id,
            item.activeVersion.id,
          );
          if (!ver || ver.version === null) return null;
          return {
            id: item.playbook.id,
            code: item.playbook.code,
            name: item.playbook.name,
            description: item.playbook.description,
            activeVersionId: ver.id,
            activeVersion: ver.version,
            inputSchema: ver.design.inputSchema,
            outputSchema: ver.design.outputSchema,
          };
        }),
      )
    ).filter((item): item is NonNullable<typeof item> => item !== null);

    const availableModels = this.#modelService
      ? (
          await this.#modelService.listModelOptions(tenantId, {
            modelType: "chat",
          })
        ).flatMap((group) =>
          group.models.map((m) => ({
            alias: formatPlaybookModelAlias(m.modelId, group.providerCode),
            providerId: group.providerId,
            providerCode: group.providerCode,
            providerName: group.providerName,
            modelId: m.modelId,
            modelName: m.name,
          })),
        )
      : [];

    const mentionsPrefix = await this.#resolveMentionsBlock(
      tenantId,
      payload.mentions,
      payload.connectorAccessFilter,
    );
    const result = await ai.streamSchemaChat(
      tenantId,
      {
        sop: payload.requirements ?? base.requirements,
        inputSchema: payload.inputSchema ?? base.design.inputSchema,
        outputSchema: payload.outputSchema ?? base.design.outputSchema,
        connectors: base.design.dependencies?.connectors ?? [],
        playbooks: base.design.dependencies?.playbooks ?? [],
        models: base.design.dependencies?.models ?? [],
        testCases: base.test.cases,
        availableConnectors,
        availablePlaybooks,
        availableModels,
        instruction: `${mentionsPrefix}${payload.instruction}`,
        history: ctx.history,
        summary: ctx.summary,
        model: payload.model,
        abortSignal: payload.abortSignal,
      },
      callbacks,
    );

    if (!payload.abortSignal?.aborted) {
      await this.#agentMessages.appendMessage({
        tenantId,
        targetType: AGENT_TARGET_PLAYBOOK,
        targetId: id,
        scope: "design",
        role: "user",
        content: payload.instruction,
        createdBy: actorUsername,
      });
      await this.#agentMessages.appendMessage({
        tenantId,
        targetType: AGENT_TARGET_PLAYBOOK,
        targetId: id,
        scope: "design",
        role: "assistant",
        content: result.replyText,
        metadata: result.metadata,
        createdBy: actorUsername,
      });
    }

    return result;
  }

  async aiTestStream(
    tenantId: string,
    id: string,
    actorUsername: string,
    payload: {
      requirements?: string;
      inputSchema?: Record<string, unknown>;
      outputSchema?: Record<string, unknown>;
      testCases?: PlaybookTestCase[];
      instruction: string;
      mentions?: PlaybookAiMention[];
      model?: ModelRef | null;
      connectorAccessFilter?: {
        userId: string;
        roleIds: readonly string[];
      };
      abortSignal?: AbortSignal;
    },
    callbacks: PlaybookAiStreamCallbacks,
  ): Promise<PlaybookAiStreamResult> {
    const ai = this.#requireAiAssistant();
    const current = await this.#repo.findById(tenantId, id);
    if (!current) {
      throw new AppError(404, "PLAYBOOK_NOT_FOUND", "剧本不存在");
    }
    const [draftVersion, active] = await Promise.all([
      this.#repo.findDraftVersion(tenantId, id),
      this.#repo.findActiveVersion(tenantId, id),
    ]);
    const base = resolveEditableVersion(draftVersion, active);
    const ctx = await this.#prepareCompactedContext(
      tenantId,
      id,
      "test",
      {
        ai,
        model: payload.model,
        abortSignal: payload.abortSignal,
      },
      callbacks,
    );

    const result = await ai.streamTestsChat(
      tenantId,
      {
        sop: payload.requirements ?? base.requirements,
        inputSchema: payload.inputSchema ?? base.design.inputSchema,
        outputSchema: payload.outputSchema ?? base.design.outputSchema,
        testCases: payload.testCases ?? base.test.cases,
        instruction: payload.instruction,
        history: ctx.history,
        summary: ctx.summary,
        model: payload.model,
        abortSignal: payload.abortSignal,
      },
      callbacks,
    );

    if (!payload.abortSignal?.aborted) {
      await this.#agentMessages.appendMessage({
        tenantId,
        targetType: AGENT_TARGET_PLAYBOOK,
        targetId: id,
        scope: "test",
        role: "user",
        content: payload.instruction,
        createdBy: actorUsername,
      });
      await this.#agentMessages.appendMessage({
        tenantId,
        targetType: AGENT_TARGET_PLAYBOOK,
        targetId: id,
        scope: "test",
        role: "assistant",
        content: result.replyText,
        metadata: result.metadata,
        createdBy: actorUsername,
      });
    }

    return result;
  }

  async aiGenerateTests(
    tenantId: string,
    id: string,
    payload: {
      requirements?: string;
      inputSchema?: Record<string, unknown>;
      outputSchema?: Record<string, unknown>;
      model?: ModelRef | null;
    },
  ): Promise<{ testCases: PlaybookTestCase[]; model: ModelRef }> {
    const ai = this.#requireAiAssistant();
    const current = await this.#repo.findById(tenantId, id);
    if (!current) {
      throw new AppError(404, "PLAYBOOK_NOT_FOUND", "剧本不存在");
    }
    const [draftVersion, active] = await Promise.all([
      this.#repo.findDraftVersion(tenantId, id),
      this.#repo.findActiveVersion(tenantId, id),
    ]);
    const base = resolveEditableVersion(draftVersion, active);
    return ai.generateTestCases(tenantId, {
      sop: payload.requirements ?? base.requirements,
      inputSchema: payload.inputSchema ?? base.design.inputSchema,
      outputSchema: payload.outputSchema ?? base.design.outputSchema,
      model: payload.model,
    });
  }

  async aiRefineCode(
    tenantId: string,
    id: string,
    actorUsername: string,
    payload: {
      code?: string;
      requirements?: string;
      inputSchema?: Record<string, unknown>;
      outputSchema?: Record<string, unknown>;
      instruction: string;
      mentions?: PlaybookAiMention[];
      selectedText?: string;
      startLine?: number;
      endLine?: number;
      model?: ModelRef | null;
    },
  ): Promise<{ code: string; model: ModelRef }> {
    const ai = this.#requireAiAssistant();
    const current = await this.#repo.findById(tenantId, id);
    if (!current) {
      throw new AppError(404, "PLAYBOOK_NOT_FOUND", "剧本不存在");
    }
    const [draftVersion, active] = await Promise.all([
      this.#repo.findDraftVersion(tenantId, id),
      this.#repo.findActiveVersion(tenantId, id),
    ]);
    const base = resolveEditableVersion(draftVersion, active);
    const history = (
      await this.#agentMessages.listMessages(
        tenantId,
        AGENT_TARGET_PLAYBOOK,
        id,
        "develop",
      )
    ).slice(-10);

    const result = await ai.refineCode(tenantId, {
      code: payload.code ?? base.develop.code,
      sop: payload.requirements ?? base.requirements,
      inputSchema: payload.inputSchema ?? base.design.inputSchema,
      outputSchema: payload.outputSchema ?? base.design.outputSchema,
      instruction: payload.instruction,
      selectedText: payload.selectedText,
      startLine: payload.startLine,
      endLine: payload.endLine,
      history,
      model: payload.model,
    });

    await this.#agentMessages.appendMessage({
      tenantId,
      targetType: AGENT_TARGET_PLAYBOOK,
      targetId: id,
      scope: "develop",
      role: "user",
      content: payload.instruction,
      createdBy: actorUsername,
    });
    await this.#agentMessages.appendMessage({
      tenantId,
      targetType: AGENT_TARGET_PLAYBOOK,
      targetId: id,
      scope: "develop",
      role: "assistant",
      content: result.sourceCode,
      createdBy: actorUsername,
    });

    return { code: result.sourceCode, model: result.model };
  }

  async aiDevelopStream(
    tenantId: string,
    id: string,
    actorUsername: string,
    payload: {
      code?: string;
      requirements?: string;
      inputSchema?: Record<string, unknown>;
      outputSchema?: Record<string, unknown>;
      instruction: string;
      mentions?: PlaybookAiMention[];
      connectorAccessFilter?: {
        userId: string;
        roleIds: readonly string[];
      };
      selectedText?: string;
      startLine?: number;
      endLine?: number;
      model?: ModelRef | null;
      abortSignal?: AbortSignal;
    },
    callbacks: PlaybookAiStreamCallbacks,
  ): Promise<PlaybookAiStreamResult> {
    const ai = this.#requireAiAssistant();
    const current = await this.#repo.findById(tenantId, id);
    if (!current) {
      throw new AppError(404, "PLAYBOOK_NOT_FOUND", "剧本不存在");
    }
    const [draftVersion, active] = await Promise.all([
      this.#repo.findDraftVersion(tenantId, id),
      this.#repo.findActiveVersion(tenantId, id),
    ]);
    const base = resolveEditableVersion(draftVersion, active);
    const ctx = await this.#prepareCompactedContext(
      tenantId,
      id,
      "develop",
      {
        ai,
        model: payload.model,
        abortSignal: payload.abortSignal,
      },
      callbacks,
    );

    const enrichedModels = await this.#enrichModelBindings(
      tenantId,
      base.design.dependencies?.models ?? [],
    );
    const mentionsPrefix = await this.#resolveMentionsBlock(
      tenantId,
      payload.mentions,
      payload.connectorAccessFilter,
    );
    const result = await ai.streamCodeChat(
      tenantId,
      {
        code: payload.code ?? base.develop.code,
        sop: payload.requirements ?? base.requirements,
        inputSchema: payload.inputSchema ?? base.design.inputSchema,
        outputSchema: payload.outputSchema ?? base.design.outputSchema,
        models: enrichedModels,
        instruction: `${mentionsPrefix}${payload.instruction}`,
        selectedText: payload.selectedText,
        startLine: payload.startLine,
        endLine: payload.endLine,
        history: ctx.history,
        summary: ctx.summary,
        model: payload.model,
        abortSignal: payload.abortSignal,
      },
      callbacks,
    );

    if (!payload.abortSignal?.aborted) {
      await this.#agentMessages.appendMessage({
        tenantId,
        targetType: AGENT_TARGET_PLAYBOOK,
        targetId: id,
        scope: "develop",
        role: "user",
        content: payload.instruction,
        createdBy: actorUsername,
      });
      await this.#agentMessages.appendMessage({
        tenantId,
        targetType: AGENT_TARGET_PLAYBOOK,
        targetId: id,
        scope: "develop",
        role: "assistant",
        content: result.replyText,
        metadata: result.metadata,
        createdBy: actorUsername,
      });
    }

    return result;
  }

  async generateWithGate(
    tenantId: string,
    id: string,
    actorUsername: string,
    payload: {
      requirements?: string;
      inputSchema?: Record<string, unknown>;
      outputSchema?: Record<string, unknown>;
      testCases?: PlaybookTestCase[];
      model?: ModelRef | null;
    },
    onProgress: (steps: AdmissionGateStep[]) => void,
    onAssistantDelta?: (delta: string) => void,
  ): Promise<PlaybookDetail> {
    const ai = this.#requireAiAssistant();
    const current = await this.#repo.findById(tenantId, id);
    if (!current) {
      throw new AppError(404, "PLAYBOOK_NOT_FOUND", "剧本不存在");
    }
    const [draftVersion, active] = await Promise.all([
      this.#repo.findDraftVersion(tenantId, id),
      this.#repo.findActiveVersion(tenantId, id),
    ]);
    const base = resolveEditableVersion(draftVersion, active);

    const requirements = payload.requirements ?? base.requirements;
    const inputSchema = payload.inputSchema ?? base.design.inputSchema;
    const outputSchema = payload.outputSchema ?? base.design.outputSchema;
    const testCases = payload.testCases ?? base.test.cases;

    const enrichedModels = await this.#enrichModelBindings(
      tenantId,
      base.design.dependencies?.models ?? [],
    );
    const { sourceCode, summary, metadata } =
      await ai.generateWithAdmissionGate(
        tenantId,
        {
          sop: requirements,
          inputSchema,
          outputSchema,
          testCases,
          diagram: base.design.diagram ?? null,
          models: enrichedModels,
          model: payload.model,
          runner: this.#runner,
        },
        onProgress,
        onAssistantDelta,
      );

    const nextStages = resetStagesFrom(base.stages, "develop");
    await this.#repo.upsertDraft(tenantId, id, {
      requirements: base.requirements,
      design: {
        ...base.design,
        dependencies: {
          connectors: base.design.dependencies?.connectors ?? [],
          playbooks: base.design.dependencies?.playbooks ?? [],
          models: enrichedModels,
        },
      },
      develop: { code: sourceCode },
      test: { cases: base.test.cases, report: null },
      stages: nextStages,
      updatedBy: actorUsername,
    });

    if (summary.trim()) {
      await this.#agentMessages.appendMessage({
        tenantId,
        targetType: AGENT_TARGET_PLAYBOOK,
        targetId: id,
        scope: "develop",
        role: "assistant",
        content: summary,
        metadata,
        createdBy: actorUsername,
      });
    }

    return this.getPlaybookDetail(tenantId, id);
  }

  async rollbackVersion(
    tenantId: string,
    id: string,
    versionId: string,
    actorUsername: string,
  ): Promise<PlaybookDetail> {
    const updated = await this.#repo.rollbackVersion(
      tenantId,
      id,
      versionId,
      actorUsername,
    );
    if (!updated) {
      throw new AppError(
        404,
        "PLAYBOOK_VERSION_NOT_FOUND",
        "剧本或目标版本不存在",
      );
    }
    return this.getPlaybookDetail(tenantId, id);
  }

  async restoreVersionToDraft(
    tenantId: string,
    id: string,
    versionId: string,
    actorUsername: string,
  ): Promise<PlaybookDetail> {
    const restored = await this.#repo.restoreVersionToDraft(
      tenantId,
      id,
      versionId,
      actorUsername,
    );
    if (!restored) {
      throw new AppError(
        404,
        "PLAYBOOK_VERSION_NOT_FOUND",
        "剧本或目标版本不存在",
      );
    }
    return this.getPlaybookDetail(tenantId, id);
  }

  async toggleStatus(
    tenantId: string,
    id: string,
    status: Extract<PlaybookStatus, "published" | "disabled">,
    actorUsername: string,
  ): Promise<PlaybookDetail> {
    const current = await this.#repo.findById(tenantId, id);
    if (!current) {
      throw new AppError(404, "PLAYBOOK_NOT_FOUND", "剧本不存在");
    }
    if (status === "published") {
      const active = await this.#repo.findActiveVersion(tenantId, id);
      if (!active) {
        throw new AppError(
          400,
          "PLAYBOOK_NOT_PUBLISHED",
          "草稿剧本需先发布版本后才能启用",
        );
      }
    }
    const updated = await this.#repo.updateStatus(
      tenantId,
      id,
      status,
      actorUsername,
    );
    if (!updated) {
      throw new AppError(404, "PLAYBOOK_NOT_FOUND", "剧本不存在");
    }
    return this.getPlaybookDetail(tenantId, id);
  }

  async deletePlaybook(tenantId: string, id: string): Promise<void> {
    const ok = await this.#repo.delete(tenantId, id);
    if (!ok) {
      throw new AppError(404, "PLAYBOOK_NOT_FOUND", "剧本不存在");
    }
    await this.#agentMessages.deleteByTarget(
      tenantId,
      AGENT_TARGET_PLAYBOOK,
      id,
    );
  }

  #buildCallbackRunFields(params: {
    tenantId: string;
    invocationId: string;
    traceId: string;
    callDepth: number;
    actorUsername: string;
    timeoutMs?: number;
    resolvedPlaybooks: ResolvedPlaybookDependency[];
    resolvedModels: ResolvedPlaybookModel[];
  }) {
    const { resolvedPlaybooks, resolvedModels } = params;
    const needsCallback =
      resolvedPlaybooks.length > 0 || resolvedModels.length > 0;
    const tokenTtlMs = Math.max(
      5 * 60_000,
      (params.timeoutMs ?? DEFAULT_PLAYBOOK_TIMEOUT_MS) + 30 * 60_000,
    );
    const callbackToken =
      needsCallback && this.#callbackOptions
        ? issuePlaybookCallbackToken(
            {
              tenantId: params.tenantId,
              parentExecutionId: params.invocationId,
              traceId: params.traceId,
              callDepth: params.callDepth,
              actorUsername: params.actorUsername,
              allowedPlaybooks: resolvedPlaybooks,
              allowedModels: resolvedModels,
            },
            this.#callbackOptions.secret,
            tokenTtlMs,
          )
        : undefined;
    return {
      ...(resolvedPlaybooks.length > 0
        ? {
            resolvedPlaybooks,
            callDepth: params.callDepth,
            ...(this.#callbackOptions && callbackToken
              ? { callbackUrl: this.#callbackOptions.url }
              : {}),
          }
        : {}),
      ...(resolvedModels.length > 0
        ? {
            resolvedModels,
            ...(this.#callbackOptions && callbackToken
              ? {
                  llmCallbackUrl: resolveLlmCallbackUrl(this.#callbackOptions),
                }
              : {}),
          }
        : {}),
      ...(needsCallback && callbackToken ? { callbackToken } : {}),
    };
  }

  async #requirePlaybookByCode(tenantId: string, code: string) {
    const pb = await this.#repo.findByCode(tenantId, code);
    if (!pb) {
      throw new AppError(404, "PLAYBOOK_NOT_FOUND", "剧本不存在");
    }
    return pb;
  }

  async listExternalPublishedPlaybooks(
    tenantId: string,
    query: {
      keyword?: string;
      page?: number;
      pageSize?: number;
      allowedPlaybookIds?: ReadonlySet<string>;
    },
  ): Promise<PaginatedResult<ExternalPlaybookSummary>> {
    const { page, pageSize } = normalizePagination(query.page, query.pageSize);
    if (query.allowedPlaybookIds && query.allowedPlaybookIds.size === 0) {
      return { items: [], total: 0, page, pageSize };
    }

    const toSummary = (
      row: Awaited<ReturnType<PlaybookRepository["listPage"]>>["items"][number],
    ): ExternalPlaybookSummary => ({
      id: row.playbook.id,
      code: row.playbook.code,
      name: row.playbook.name,
      description: row.playbook.description,
      activeVersion: row.activeVersion?.version ?? 1,
      activeVersionId: row.activeVersion?.id ?? "",
      updatedAt: row.playbook.updatedAt.toISOString(),
    });

    // For app credentials with explicit whitelist, filter published items against grants.
    if (query.allowedPlaybookIds) {
      const allPublished = await this.#repo.listPage({
        tenantId,
        keyword: query.keyword?.trim() || undefined,
        status: "published",
        page: 1,
        pageSize: 500,
      });
      const matched = allPublished.items
        .filter(
          (row) =>
            row.activeVersion !== null &&
            query.allowedPlaybookIds?.has(row.playbook.id),
        )
        .map(toSummary);
      const start = (page - 1) * pageSize;
      return {
        items: matched.slice(start, start + pageSize),
        total: matched.length,
        page,
        pageSize,
      };
    }

    const result = await this.#repo.listPage({
      tenantId,
      keyword: query.keyword?.trim() || undefined,
      status: "published",
      page,
      pageSize,
    });
    const items = result.items
      .filter((row) => row.activeVersion !== null)
      .map(toSummary);
    return { items, total: result.total, page, pageSize };
  }

  async getExternalPublishedPlaybookByCode(
    tenantId: string,
    code: string,
    options?: { readonly allowedPlaybookIds?: ReadonlySet<string> },
  ): Promise<ExternalPlaybookDetail> {
    const pb = await this.#requirePlaybookByCode(tenantId, code);
    if (options?.allowedPlaybookIds && !options.allowedPlaybookIds.has(pb.id)) {
      throw new AppError(
        403,
        "PLAYBOOK_ACCESS_DENIED",
        "当前应用凭证无权访问该剧本",
      );
    }
    if (pb.status !== "published" || !pb.activeVersionId) {
      throw new AppError(
        409,
        "PLAYBOOK_NOT_AVAILABLE",
        "目标剧本未发布或已停用",
      );
    }
    const active = await this.#repo.findVersionById(
      tenantId,
      pb.id,
      pb.activeVersionId,
    );
    if (!active || active.version === null) {
      throw new AppError(
        409,
        "PLAYBOOK_NOT_AVAILABLE",
        "目标剧本未发布或已停用",
      );
    }
    return {
      id: pb.id,
      code: pb.code,
      name: pb.name,
      description: pb.description,
      activeVersion: active.version,
      activeVersionId: active.id,
      inputSchema: active.design.inputSchema,
      outputSchema: active.design.outputSchema,
      updatedAt: pb.updatedAt.toISOString(),
    };
  }

  async submitPublishedPlaybookByCode(
    tenantId: string,
    code: string,
    payload: {
      input?: Record<string, unknown>;
      version?: number;
      timeoutMs?: number;
      traceId?: string;
      actorUsername: string;
      credentialId?: string | null;
      allowedPlaybookIds?: ReadonlySet<string>;
    },
  ): Promise<PlaybookInvocationAccepted> {
    const pb = await this.#requirePlaybookByCode(tenantId, code);
    if (payload.allowedPlaybookIds && !payload.allowedPlaybookIds.has(pb.id)) {
      throw new AppError(
        403,
        "PLAYBOOK_ACCESS_DENIED",
        "当前应用凭证无权调用该剧本",
      );
    }
    if (pb.status !== "published" || !pb.activeVersionId) {
      throw new AppError(
        409,
        "PLAYBOOK_NOT_AVAILABLE",
        "目标剧本未发布或已停用",
      );
    }

    let targetVersionId = pb.activeVersionId;
    if (payload.version !== undefined) {
      const versions = await this.#repo.listPublishedVersions(tenantId, pb.id);
      const matched = versions.find((v) => v.version === payload.version);
      if (!matched) {
        throw new AppError(404, "PLAYBOOK_VERSION_NOT_FOUND", "目标版本不存在");
      }
      targetVersionId = matched.id;
    }

    return this.submitPlaybookInvocation(tenantId, pb.id, {
      input: payload.input,
      versionId: targetVersionId,
      useDraft: false,
      timeoutMs: payload.timeoutMs,
      traceId: payload.traceId,
      actorUsername: payload.actorUsername,
      credentialId: payload.credentialId ?? null,
      source: "api",
    });
  }

  async getExternalExecution(
    tenantId: string,
    executionId: string,
    access:
      | { readonly kind: "app_credential"; readonly credentialId: string }
      | {
          readonly kind: "oauth_user";
          readonly actorUsername: string;
          readonly canReadAll: boolean;
        },
  ): Promise<PlaybookExecutionDetail> {
    const executionRepo = this.#requireExecutionRepo();
    const detail = await executionRepo.findById(tenantId, executionId);
    if (!detail) {
      throw new AppError(404, "EXECUTION_NOT_FOUND", "执行记录不存在");
    }
    if (access.kind === "app_credential") {
      if (detail.credentialId !== access.credentialId) {
        throw new AppError(403, "FORBIDDEN", "当前应用凭证无权查看该执行记录");
      }
      return { ...detail, executor: null, logs: [] };
    }
    if (!access.canReadAll && detail.createdBy !== access.actorUsername) {
      throw new AppError(403, "FORBIDDEN", "没有查看该执行记录的权限");
    }
    return detail;
  }

  async cancelExternalExecution(
    tenantId: string,
    executionId: string,
    access:
      | { readonly kind: "app_credential"; readonly credentialId: string }
      | {
          readonly kind: "oauth_user";
          readonly actorUsername: string;
          readonly canCancelAll: boolean;
        },
  ): Promise<PlaybookExecutionDetail> {
    const executionRepo = this.#requireExecutionRepo();
    const existing = await executionRepo.findById(tenantId, executionId);
    if (!existing) {
      throw new AppError(404, "EXECUTION_NOT_FOUND", "执行记录不存在");
    }
    if (access.kind === "app_credential") {
      if (existing.credentialId !== access.credentialId) {
        throw new AppError(403, "FORBIDDEN", "当前应用凭证无权取消该执行记录");
      }
      const cancelled = await this.cancelExecution(tenantId, executionId, {
        canCancelAll: true,
      });
      return { ...cancelled, executor: null, logs: [] };
    }
    return this.cancelExecution(tenantId, executionId, {
      actorUsername: access.actorUsername,
      canCancelAll: access.canCancelAll,
    });
  }

  async listExternalExecutions(
    tenantId: string,
    query: ListExternalExecutionsQuery,
    access:
      | { readonly kind: "app_credential"; readonly credentialId: string }
      | {
          readonly kind: "oauth_user";
          readonly actorUsername: string;
          readonly canReadAll: boolean;
        },
  ): Promise<PaginatedResult<PlaybookExecutionItem>> {
    const executionRepo = this.#requireExecutionRepo();
    const page =
      typeof query.page === "number" && Number.isFinite(query.page)
        ? Math.max(1, Math.trunc(query.page))
        : 1;
    const pageSize =
      typeof query.pageSize === "number" && Number.isFinite(query.pageSize)
        ? Math.min(100, Math.max(1, Math.trunc(query.pageSize)))
        : 20;

    let playbookId: string | undefined;
    const playbookCode = query.playbookCode?.trim();
    if (playbookCode) {
      const pb = await this.#repo.findByCode(tenantId, playbookCode);
      if (!pb) {
        return { items: [], total: 0, page, pageSize };
      }
      playbookId = pb.id;
    }

    const fromDate = query.from ? new Date(query.from) : undefined;
    const toDate = query.to ? new Date(query.to) : undefined;
    const validFrom =
      fromDate && !Number.isNaN(fromDate.getTime()) ? fromDate : undefined;
    const validTo =
      toDate && !Number.isNaN(toDate.getTime()) ? toDate : undefined;

    const result = await executionRepo.listPage({
      tenantId,
      page,
      pageSize,
      playbookId,
      traceId: query.traceId?.trim() || undefined,
      status: query.status,
      source: query.source,
      keyword: query.keyword?.trim() || undefined,
      from: validFrom,
      to: validTo,
      ...(access.kind === "app_credential"
        ? { credentialId: access.credentialId }
        : access.canReadAll
          ? {}
          : { createdBy: access.actorUsername }),
    });

    if (access.kind === "app_credential") {
      return {
        ...result,
        items: result.items.map((item) => ({ ...item, executor: null })),
      };
    }
    return result;
  }

  async createExternalPlaybook(
    tenantId: string,
    actorUsername: string,
    payload: ExternalCreatePlaybookRequest,
  ): Promise<ExternalPlaybookDraft> {
    const created = await this.createPlaybook(tenantId, actorUsername, payload);
    return this.getExternalPlaybookDraftByCode(tenantId, created.code);
  }

  async getExternalPlaybookDraftByCode(
    tenantId: string,
    code: string,
  ): Promise<ExternalPlaybookDraft> {
    const pb = await this.#requirePlaybookByCode(tenantId, code);
    const [draftVersion, active] = await Promise.all([
      this.#repo.findDraftVersion(tenantId, pb.id),
      this.#repo.findActiveVersion(tenantId, pb.id),
    ]);
    const editable = resolveEditableVersion(draftVersion, active);
    return {
      id: pb.id,
      code: pb.code,
      name: pb.name,
      description: pb.description,
      status: pb.status,
      activeVersion: active?.version ?? null,
      hasDraft: draftVersion !== null,
      requirements: editable.requirements,
      design: editable.design,
      develop: editable.develop,
      test: editable.test,
      stages: editable.stages,
      updatedAt: pb.updatedAt.toISOString(),
    };
  }

  async updateExternalPlaybookDraftByCode(
    tenantId: string,
    code: string,
    actorUsername: string,
    payload: ExternalUpdatePlaybookDraftRequest,
    connectorAccessFilter?: {
      readonly userId: string;
      readonly roleIds: readonly string[];
    },
  ): Promise<ExternalPlaybookDraft> {
    const pb = await this.#requirePlaybookByCode(tenantId, code);
    await this.updateDraft(
      tenantId,
      pb.id,
      actorUsername,
      {
        name: payload.name,
        description: payload.description,
        requirements: payload.requirements,
        design: payload.design,
        develop: payload.develop,
        testCases: payload.testCases,
      },
      connectorAccessFilter,
    );
    return this.getExternalPlaybookDraftByCode(tenantId, code);
  }

  async confirmExternalPlaybookStageByCode(
    tenantId: string,
    code: string,
    stage: Exclude<PlaybookGateStage, "test">,
    actorUsername: string,
    payload?: ConfirmPlaybookStageRequest,
    connectorAccessFilter?: {
      readonly userId: string;
      readonly roleIds: readonly string[];
    },
  ): Promise<ExternalPlaybookDraft> {
    const pb = await this.#requirePlaybookByCode(tenantId, code);
    await this.confirmStage(
      tenantId,
      pb.id,
      stage,
      actorUsername,
      payload,
      connectorAccessFilter,
    );
    return this.getExternalPlaybookDraftByCode(tenantId, code);
  }

  async testExternalPlaybookByCode(
    tenantId: string,
    code: string,
    override: ExternalTestPlaybookRequest | undefined,
    actorUsername: string,
  ): Promise<PlaybookTestReport> {
    const pb = await this.#requirePlaybookByCode(tenantId, code);
    return this.testDraft(tenantId, pb.id, override, actorUsername);
  }

  async publishExternalPlaybookByCode(
    tenantId: string,
    code: string,
    actorUsername: string,
    payload: ExternalPublishPlaybookRequest,
    connectorAccessFilter?: {
      readonly userId: string;
      readonly roleIds: readonly string[];
    },
  ): Promise<ExternalPlaybookDetail> {
    const pb = await this.#requirePlaybookByCode(tenantId, code);
    await this.publishPlaybook(
      tenantId,
      pb.id,
      actorUsername,
      { changelog: payload.changelog },
      connectorAccessFilter,
    );
    return this.getExternalPublishedPlaybookByCode(tenantId, code);
  }

  async #prepareInvocation(
    tenantId: string,
    id: string,
    payload: {
      input?: Record<string, unknown>;
      versionId?: string;
      useDraft?: boolean;
      timeoutMs?: number;
      traceId?: string;
      parentExecutionId?: string;
      callDepth?: number;
      actorUsername?: string;
      source?: PlaybookExecutionSource;
    },
  ): Promise<{
    runner: PlaybookRunner;
    invocationId: string;
    traceId: string;
    parentExecutionId: string | null;
    targetVersionId: string | null;
    input: Record<string, unknown>;
    callDepth: number;
    request: PlaybookExecutionRequest;
  }> {
    const runner = this.#requireRunner();
    const current = await this.#repo.findById(tenantId, id);
    if (!current) {
      throw new AppError(404, "PLAYBOOK_NOT_FOUND", "剧本不存在");
    }

    let sourceCode: string;
    let bindings: PlaybookConnectorBinding[] = [];
    let playbookBindings: PlaybookDependencyBinding[] = [];
    let modelBindings: PlaybookModelBinding[] = [];
    let targetVersionId: string | null = null;
    if (payload.versionId) {
      const version = await this.#repo.findVersionById(
        tenantId,
        id,
        payload.versionId,
      );
      if (!version) {
        throw new AppError(404, "PLAYBOOK_VERSION_NOT_FOUND", "目标版本不存在");
      }
      sourceCode = version.develop.code;
      targetVersionId = version.id;
      bindings = version.design.dependencies?.connectors ?? [];
      playbookBindings = version.design.dependencies?.playbooks ?? [];
      modelBindings = version.design.dependencies?.models ?? [];
    } else if (payload.useDraft) {
      const [draftVersion, active] = await Promise.all([
        this.#repo.findDraftVersion(tenantId, id),
        this.#repo.findActiveVersion(tenantId, id),
      ]);
      const base = resolveEditableVersion(draftVersion, active);
      const draftCheck = checkPlaybookSourceCode(base.develop.code);
      if (!draftCheck.ok) {
        throw new AppError(
          400,
          "STATIC_CHECK_FAILED",
          draftCheck.issues.find((i) => i.severity === "error")?.message ??
            "草稿代码静态检查未通过，无法执行",
        );
      }
      sourceCode = base.develop.code;
      bindings = base.design.dependencies?.connectors ?? [];
      playbookBindings = base.design.dependencies?.playbooks ?? [];
      modelBindings = base.design.dependencies?.models ?? [];
    } else {
      const active = await this.#repo.findActiveVersion(tenantId, id);
      sourceCode = active
        ? active.develop.code
        : createEmptyEditableSnapshot().develop.code;
      targetVersionId = active?.id ?? null;
      if (active) {
        bindings = active.design.dependencies?.connectors ?? [];
        playbookBindings = active.design.dependencies?.playbooks ?? [];
        modelBindings = active.design.dependencies?.models ?? [];
      }
    }

    const resolvedConnectors = await this.#resolveConnectors(
      tenantId,
      bindings,
    );
    const resolvedPlaybooks: ResolvedPlaybookDependency[] =
      playbookBindings.map((b) => ({
        alias: b.alias,
        playbookId: b.playbookId,
        playbookVersionId: b.playbookVersionId,
      }));
    const resolvedModels: ResolvedPlaybookModel[] = modelBindings.map((b) => ({
      alias: b.alias,
      providerId: b.providerId,
      modelId: b.modelId,
    }));

    const input =
      payload.input &&
      typeof payload.input === "object" &&
      !Array.isArray(payload.input)
        ? payload.input
        : {};

    const timeoutMs = Math.max(
      100,
      Math.min(
        this.#maxTimeoutMs,
        Math.trunc(payload.timeoutMs ?? DEFAULT_PLAYBOOK_TIMEOUT_MS),
      ),
    );
    const invocationId = randomUUID();
    const traceId = normalizeTraceId(payload.traceId) ?? randomUUID();
    const parentExecutionId = payload.parentExecutionId ?? null;
    const callDepth = payload.callDepth ?? 0;
    const callbackFields = this.#buildCallbackRunFields({
      tenantId,
      invocationId,
      traceId,
      callDepth,
      actorUsername: payload.actorUsername ?? "",
      timeoutMs,
      resolvedPlaybooks,
      resolvedModels,
    });

    const request: PlaybookExecutionRequest = {
      invocationId,
      traceId,
      ...(parentExecutionId ? { parentExecutionId } : {}),
      tenantId,
      sourceCode,
      input,
      timeoutMs,
      ...(resolvedConnectors ? { resolvedConnectors } : {}),
      ...callbackFields,
    };

    return {
      runner,
      invocationId,
      traceId,
      parentExecutionId,
      targetVersionId,
      input,
      callDepth,
      request,
    };
  }

  async #finishExecutionRecord(params: {
    tenantId: string;
    invocationId: string;
    result: PlaybookExecutionResult;
    fallbackDurationMs?: number;
    finishedAt?: Date;
  }): Promise<void> {
    if (!this.#executionRepo) return;
    const { tenantId, invocationId, result } = params;
    const finishedAt = params.finishedAt ?? new Date();
    const durationMs = result.durationMs ?? params.fallbackDurationMs ?? 0;
    const status: PlaybookExecutionTerminalStatus = result.ok
      ? "succeeded"
      : result.error?.code === "ABORTED"
        ? "cancelled"
        : "failed";
    const rawErrorMessage = result.ok ? "" : (result.error?.message ?? "");
    const startedAt =
      durationMs > 0 ? new Date(finishedAt.getTime() - durationMs) : finishedAt;

    await this.#executionRepo.finish({
      id: invocationId,
      tenantId,
      status,
      errorCode: result.ok
        ? null
        : (result.error?.code ?? "RUNTIME_ERROR").slice(0, 32),
      errorMessage:
        rawErrorMessage.length > 2048
          ? `${rawErrorMessage.slice(0, 2048)}...[TRUNCATED]`
          : rawErrorMessage,
      output: result.ok ? toRedactedRecord(result.output) : null,
      logs: redactExecutionLogs(result.logs),
      executor: result.executor ?? null,
      durationMs,
      startedAt,
      finishedAt,
    });
  }

  async #createExecutionRecord(params: {
    id: string;
    traceId: string;
    parentExecutionId: string | null;
    tenantId: string;
    playbookId: string;
    versionId: string | null;
    source?: PlaybookExecutionSource;
    input: Record<string, unknown>;
    credentialId?: string | null;
    actorUsername?: string;
  }): Promise<void> {
    if (!this.#executionRepo) return;
    await this.#executionRepo.create({
      id: params.id,
      traceId: params.traceId,
      parentExecutionId: params.parentExecutionId,
      tenantId: params.tenantId,
      playbookId: params.playbookId,
      versionId: params.versionId,
      source: params.source ?? "test_run",
      status: "created",
      input: toRedactedRecord(params.input),
      credentialId: params.credentialId ?? null,
      createdBy: params.actorUsername ?? "",
    });
  }

  async #finishEmptyExecution(params: {
    id: string;
    tenantId: string;
    status: Extract<PlaybookExecutionTerminalStatus, "failed" | "cancelled">;
    errorCode: string;
    errorMessage: string;
    durationMs: number | null;
  }): Promise<void> {
    await this.#executionRepo?.finish({
      id: params.id,
      tenantId: params.tenantId,
      status: params.status,
      errorCode: params.errorCode,
      errorMessage: params.errorMessage,
      output: null,
      logs: [],
      executor: null,
      durationMs: params.durationMs,
      finishedAt: new Date(),
    });
  }

  async #runInlineFallback(
    runner: PlaybookRunner,
    tenantId: string,
    invocationId: string,
    request: PlaybookExecutionRequest,
    pool: PlaybookExecutionPool,
  ): Promise<void> {
    const startedAt = Date.now();
    await this.#executionRepo?.markRunning({
      id: invocationId,
      tenantId,
      executor: null,
      startedAt: new Date(startedAt),
    });
    try {
      const result = await runner.run(request, { pool });
      await this.#finishExecutionRecord({
        tenantId,
        invocationId,
        result,
        fallbackDurationMs: Date.now() - startedAt,
      });
    } catch (err) {
      await this.#finishEmptyExecution({
        id: invocationId,
        tenantId,
        status: "failed",
        errorCode: "RUNNER_UNAVAILABLE",
        errorMessage: err instanceof Error ? err.message : "执行器调用失败",
        durationMs: Date.now() - startedAt,
      });
    }
  }

  async handleRuntimeEvent(event: RuntimeExecutionEvent): Promise<void> {
    if (!this.#executionRepo) return;
    if (event.type === "started") {
      await this.#executionRepo.markRunning({
        id: event.invocationId,
        tenantId: event.tenantId,
        executor: event.executor,
        startedAt: new Date(event.startedAt),
      });
      return;
    }

    await this.#finishExecutionRecord({
      tenantId: event.tenantId,
      invocationId: event.invocationId,
      result: event.result,
      finishedAt: new Date(event.finishedAt),
    });
  }

  async handleRuntimeJobFailed(
    invocationId: string,
    _reason: string,
  ): Promise<void> {
    if (!this.#executionRepo) return;
    if (
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        invocationId,
      )
    ) {
      return;
    }
    const record = await this.#executionRepo.findStatusByIdGlobal(invocationId);
    if (!record || isPlaybookExecutionTerminal(record.status)) return;

    const isCancelling = record.status === "cancelling";
    await this.#finishEmptyExecution({
      id: record.id,
      tenantId: record.tenantId,
      status: isCancelling ? "cancelled" : "failed",
      errorCode: isCancelling ? "ABORTED" : "RUNNER_UNAVAILABLE",
      errorMessage: isCancelling
        ? "执行已取消"
        : "运行时节点异常中断，任务未能完成",
      durationMs: null,
    });
  }

  /**
   * Asynchronously accepts a playbook invocation:
   * persists an execution record (`created`), enqueues the task onto the
   * pull-based runtime queue (`pending`), and returns immediately without
   * blocking on execution completion.
   */
  async submitPlaybookInvocation(
    tenantId: string,
    id: string,
    payload: {
      input?: Record<string, unknown>;
      versionId?: string;
      useDraft?: boolean;
      timeoutMs?: number;
      traceId?: string;
      parentExecutionId?: string;
      callDepth?: number;
      actorUsername?: string;
      credentialId?: string | null;
      source?: PlaybookExecutionSource;
    },
  ): Promise<PlaybookInvocationAccepted> {
    const prepared = await this.#prepareInvocation(tenantId, id, payload);
    const {
      runner,
      invocationId,
      traceId,
      parentExecutionId,
      targetVersionId,
      input,
      callDepth,
      request,
    } = prepared;
    const createdAt = new Date();

    await this.#createExecutionRecord({
      id: invocationId,
      traceId,
      parentExecutionId,
      tenantId,
      playbookId: id,
      versionId: targetVersionId,
      source: payload.source,
      input,
      credentialId: payload.credentialId ?? null,
      actorUsername: payload.actorUsername,
    });

    const pool: PlaybookExecutionPool =
      callDepth > 0 ? "interactive" : "playbooks";
    try {
      if (runner.submit) {
        await runner.submit(request, { pool });
        await this.#executionRepo?.markPending(tenantId, invocationId);
      } else {
        // Fallback for minimal mock runners in unit tests that only implement run().
        await this.#executionRepo?.markPending(tenantId, invocationId);
        void this.#runInlineFallback(
          runner,
          tenantId,
          invocationId,
          request,
          pool,
        );
      }
    } catch (error) {
      console.warn(
        `[playbook] failed to enqueue invocation ${invocationId}:`,
        error instanceof Error ? error.message : String(error),
      );
      await this.#finishEmptyExecution({
        id: invocationId,
        tenantId,
        status: "failed",
        errorCode: "RUNNER_UNAVAILABLE",
        errorMessage: "任务投递运行时队列失败",
        durationMs: 0,
      });
      throw new AppError(
        503,
        "RUNTIME_UNAVAILABLE",
        "运行时任务队列不可用，请稍后重试",
      );
    }

    return {
      executionId: invocationId,
      traceId,
      status: "pending",
      createdAt: createdAt.toISOString(),
    };
  }

  async getPlaybookExecution(
    tenantId: string,
    playbookId: string,
    executionId: string,
    access?: {
      readonly actorUsername: string;
      readonly canReadAll: boolean;
    },
  ): Promise<PlaybookExecutionDetail> {
    const executionRepo = this.#requireExecutionRepo();
    const detail = await executionRepo.findById(tenantId, executionId);
    if (!detail || detail.playbookId !== playbookId) {
      throw new AppError(404, "EXECUTION_NOT_FOUND", "执行记录不存在");
    }
    if (
      access &&
      !access.canReadAll &&
      detail.createdBy !== access.actorUsername
    ) {
      throw new AppError(403, "FORBIDDEN", "没有查看该执行记录的权限");
    }
    return detail;
  }

  async cancelExecution(
    tenantId: string,
    executionId: string,
    options?: {
      readonly playbookId?: string;
      readonly actorUsername?: string;
      readonly canCancelAll?: boolean;
    },
  ): Promise<PlaybookExecutionDetail> {
    const executionRepo = this.#requireExecutionRepo();
    const existing = await executionRepo.findById(tenantId, executionId);
    if (
      !existing ||
      (options?.playbookId && existing.playbookId !== options.playbookId)
    ) {
      throw new AppError(404, "EXECUTION_NOT_FOUND", "执行记录不存在");
    }
    if (
      options?.canCancelAll === false &&
      existing.createdBy !== (options.actorUsername ?? "")
    ) {
      throw new AppError(403, "FORBIDDEN", "没有取消该执行记录的权限");
    }
    if (isPlaybookExecutionTerminal(existing.status)) {
      return existing;
    }

    const runner = this.#runner;
    if (existing.status === "created" || existing.status === "pending") {
      const outcome = runner?.cancel
        ? await runner.cancel(executionId)
        : "removed";
      if (outcome === "already_completed") {
        // Job already finished on Runtime; let pc-runtime-events persist the true result.
      } else if (outcome === "removed" || outcome === "not_found") {
        await this.#finishEmptyExecution({
          id: executionId,
          tenantId,
          status: "cancelled",
          errorCode: "ABORTED",
          errorMessage: "执行已取消",
          durationMs: 0,
        });
      } else {
        await executionRepo.markCancelling(tenantId, executionId);
      }
    } else {
      // status === "running" | "cancelling"
      const outcome = runner?.cancel
        ? await runner.cancel(executionId)
        : "not_found";
      if (outcome === "already_completed") {
        // Job already finished on Runtime; let pc-runtime-events persist the true result.
      } else if (outcome === "not_found" || outcome === "removed") {
        await this.#finishEmptyExecution({
          id: executionId,
          tenantId,
          status: "cancelled",
          errorCode: "ABORTED",
          errorMessage: "执行已取消",
          durationMs: 0,
        });
      } else {
        await executionRepo.markCancelling(tenantId, executionId);
      }
    }

    return (await executionRepo.findById(tenantId, executionId)) ?? existing;
  }

  /**
   * Enqueues and awaits a playbook execution result.
   * Used by nested child playbook calls (`ctx.playbook(alias).call`) and
   * internal synchronous callers while still executing over the pull queue.
   */
  async invokePlaybook(
    tenantId: string,
    id: string,
    payload: {
      input?: Record<string, unknown>;
      versionId?: string;
      useDraft?: boolean;
      timeoutMs?: number;
      traceId?: string;
      parentExecutionId?: string;
      callDepth?: number;
      actorUsername?: string;
      source?: PlaybookExecutionSource;
      signal?: AbortSignal;
    },
  ): Promise<PlaybookExecutionResult> {
    const prepared = await this.#prepareInvocation(tenantId, id, payload);
    const {
      runner,
      invocationId,
      traceId,
      parentExecutionId,
      targetVersionId,
      input,
      callDepth,
      request,
    } = prepared;

    await this.#createExecutionRecord({
      id: invocationId,
      traceId,
      parentExecutionId,
      tenantId,
      playbookId: id,
      versionId: targetVersionId,
      source: payload.source,
      input,
      actorUsername: payload.actorUsername,
    });

    const startedAt = Date.now();
    const pool: PlaybookExecutionPool =
      callDepth > 0 ? "interactive" : "playbooks";
    let result: PlaybookExecutionResult;
    try {
      result = await runner.run(request, {
        pool,
        emitEvents: Boolean(this.#executionRepo),
        signal: payload.signal,
        onQueued: async () => {
          await this.#executionRepo?.markPending(tenantId, invocationId);
        },
      });
    } catch (error) {
      await this.#finishEmptyExecution({
        id: invocationId,
        tenantId,
        status: "failed",
        errorCode: "RUNNER_UNAVAILABLE",
        errorMessage: "执行器调用失败",
        durationMs: Date.now() - startedAt,
      });
      throw error;
    }

    await this.#finishExecutionRecord({
      tenantId,
      invocationId,
      result,
      fallbackDurationMs: Date.now() - startedAt,
    });

    return { ...result, traceId };
  }

  async testDraft(
    tenantId: string,
    id: string,
    override?: RunPlaybookTestRequest,
    actorUsername = "system",
  ): Promise<PlaybookTestReport> {
    const runner = this.#requireRunner();
    const current = await this.#repo.findById(tenantId, id);
    if (!current) {
      throw new AppError(404, "PLAYBOOK_NOT_FOUND", "剧本不存在");
    }
    const [draftVersion, active] = await Promise.all([
      this.#repo.findDraftVersion(tenantId, id),
      this.#repo.findActiveVersion(tenantId, id),
    ]);
    const base = resolveEditableVersion(draftVersion, active);

    const code = override?.code ?? base.develop.code;
    const inputSchema = override?.inputSchema ?? base.design.inputSchema;
    const outputSchema = override?.outputSchema ?? base.design.outputSchema;
    const testCases = override?.testCases ?? base.test.cases;
    const targetCaseId = override?.caseId?.trim() || undefined;

    if (
      targetCaseId !== undefined &&
      !testCases.some((c) => c.id === targetCaseId)
    ) {
      throw new AppError(400, "TEST_CASE_NOT_FOUND", "指定的测试用例不存在");
    }

    const staticCheck = this.#runStaticAndSchemaCheck(
      code,
      inputSchema,
      outputSchema,
      testCases,
    );

    const staticLogEntry: PlaybookExecutionLog = {
      timestamp: new Date().toISOString(),
      level: staticCheck.ok ? "info" : "error",
      message: staticCheck.ok
        ? "静态检查与 Schema 校验通过"
        : `静态检查发现 ${staticCheck.issues.filter((i) => i.severity === "error").length} 个错误`,
    };
    const logs: PlaybookExecutionLog[] = [staticLogEntry];

    const persistReport = async (
      report: PlaybookTestReport,
      options?: { partialPending?: boolean },
    ) => {
      const nextDesign: PlaybookDesign = {
        ...base.design,
        inputSchema,
        outputSchema,
      };
      const nextDevelop: PlaybookDevelop = { code };
      const nextTest: PlaybookTest = { cases: testCases, report };
      const snapshot: PlaybookStageSnapshot = {
        requirements: base.requirements,
        design: nextDesign,
        develop: nextDevelop,
        test: nextTest,
      };
      const nextStages = options?.partialPending
        ? {
            ...cloneStages(base.stages),
            test: createEmptyStageGate("pending"),
          }
        : applyTestStageResult(base.stages, snapshot, report, actorUsername);
      await this.#repo.upsertDraft(tenantId, id, {
        requirements: snapshot.requirements,
        design: snapshot.design,
        develop: snapshot.develop,
        test: snapshot.test,
        stages: nextStages,
        updatedBy: actorUsername,
      });
    };

    if (!staticCheck.ok) {
      const report: PlaybookTestReport = {
        ok: false,
        staticCheck,
        testResults: [],
        logs,
        ranAt: new Date().toISOString(),
        ranBy: actorUsername,
      };
      await persistReport(report);
      return report;
    }

    // Rule: 0 test cases skips runner execution; compile/static check pass = test passed.
    if (testCases.length === 0) {
      logs.push({
        timestamp: new Date().toISOString(),
        level: "info",
        message: "当前无测试用例，仅执行编译与静态检查并视为通过",
      });
      const report: PlaybookTestReport = {
        ok: true,
        staticCheck,
        testResults: [],
        logs,
        ranAt: new Date().toISOString(),
        ranBy: actorUsername,
      };
      await persistReport(report);
      return report;
    }

    const bindings =
      draftVersion !== null
        ? (draftVersion.design.dependencies?.connectors ?? [])
        : active && this.#connectorService
          ? await this.#connectorService.listPlaybookVersionBindings(
              tenantId,
              active.id,
            )
          : [];
    const resolvedConnectors = await this.#resolveConnectors(
      tenantId,
      bindings,
    );
    const playbookBindings: PlaybookDependencyBinding[] =
      base.design.dependencies?.playbooks ?? [];
    const resolvedPlaybooks: ResolvedPlaybookDependency[] =
      playbookBindings.map((b) => ({
        alias: b.alias,
        playbookId: b.playbookId,
        playbookVersionId: b.playbookVersionId,
      }));
    const modelBindings: PlaybookModelBinding[] =
      base.design.dependencies?.models ?? [];
    const resolvedModels: ResolvedPlaybookModel[] = modelBindings.map((b) => ({
      alias: b.alias,
      providerId: b.providerId,
      modelId: b.modelId,
    }));
    const testTraceId = randomUUID();

    const casesToExecute = targetCaseId
      ? testCases.filter((tc) => tc.id === targetCaseId)
      : testCases;

    const executedMap = new Map<string, PlaybookTestCaseResult>();
    for (const tc of casesToExecute) {
      const invocationId = randomUUID();
      const callbackFields = this.#buildCallbackRunFields({
        tenantId,
        invocationId,
        traceId: testTraceId,
        callDepth: 0,
        actorUsername: "test",
        resolvedPlaybooks,
        resolvedModels,
      });
      const exec = await runner.run({
        invocationId,
        traceId: testTraceId,
        tenantId,
        sourceCode: code,
        input: tc.input,
        timeoutMs: 15_000,
        ...(resolvedConnectors ? { resolvedConnectors } : {}),
        ...callbackFields,
      });

      const caseLogs: PlaybookExecutionLog[] = [...exec.logs];

      if (!exec.ok) {
        const errorMessage = exec.error?.message ?? "运行时执行失败";
        caseLogs.push({
          timestamp: new Date().toISOString(),
          level: "error",
          message: `未通过：${errorMessage}`,
        });
        executedMap.set(tc.id, {
          id: tc.id,
          name: tc.name,
          passed: false,
          durationMs: exec.durationMs,
          actualOutput: exec.output,
          expectedOutput: tc.expectedOutput,
          errorMessage,
          runtimeError: true,
          logs: caseLogs,
        });
        continue;
      }

      const matched = isDeepStrictEqual(exec.output, tc.expectedOutput);
      caseLogs.push({
        timestamp: new Date().toISOString(),
        level: matched ? "info" : "warn",
        message: matched
          ? `通过（${exec.durationMs}ms）`
          : `输出与期望不一致（${exec.durationMs}ms）`,
      });
      executedMap.set(tc.id, {
        id: tc.id,
        name: tc.name,
        passed: matched,
        durationMs: exec.durationMs,
        actualOutput: exec.output,
        expectedOutput: tc.expectedOutput,
        ...(matched ? {} : { errorMessage: "实际输出与期望输出不一致" }),
        logs: caseLogs,
      });
    }

    const sameUpstream =
      targetCaseId !== undefined &&
      code === base.develop.code &&
      isDeepStrictEqual(inputSchema, base.design.inputSchema) &&
      isDeepStrictEqual(outputSchema, base.design.outputSchema) &&
      Boolean(base.test.report?.staticCheck.ok);

    const testResults: PlaybookTestCaseResult[] = [];
    for (const tc of testCases) {
      const freshlyRun = executedMap.get(tc.id);
      if (freshlyRun) {
        testResults.push(freshlyRun);
        continue;
      }
      if (sameUpstream) {
        const prevCase = base.test.cases.find((c) => c.id === tc.id);
        const prevResult = base.test.report?.testResults.find(
          (r) => r.id === tc.id,
        );
        if (
          prevCase &&
          prevResult &&
          isDeepStrictEqual(prevCase.input, tc.input) &&
          isDeepStrictEqual(prevCase.expectedOutput, tc.expectedOutput)
        ) {
          testResults.push({ ...prevResult, name: tc.name });
        }
      }
    }

    for (const res of testResults) {
      if (res.logs && res.logs.length > 0) {
        for (const entry of res.logs) {
          logs.push({
            ...entry,
            message: `[${res.name}] ${entry.message}`,
          });
        }
      } else if (base.test.report?.logs) {
        const prefix = `[${res.name}] `;
        for (const entry of base.test.report.logs) {
          if (entry.message.startsWith(prefix)) {
            logs.push(entry);
          }
        }
      }
    }

    const allCovered = testResults.length === testCases.length;
    const allPassed = allCovered && testResults.every((r) => r.passed);
    const anyFailed = testResults.some((r) => !r.passed);
    const report: PlaybookTestReport = {
      ok: staticCheck.ok && allPassed,
      staticCheck,
      testResults,
      logs,
      ranAt: new Date().toISOString(),
      ranBy: actorUsername,
    };
    await persistReport(report, {
      partialPending: staticCheck.ok && !allCovered && !anyFailed,
    });
    return report;
  }
}

const TRACE_ID_PATTERN = /^[A-Za-z0-9._:-]{1,64}$/;

function normalizeTraceId(raw: string | undefined): string | undefined {
  const trimmed = raw?.trim();
  if (!trimmed || !TRACE_ID_PATTERN.test(trimmed)) return undefined;
  return trimmed;
}

function toRedactedRecord(value: unknown): Record<string, unknown> | null {
  const redacted = redactPayload(value);
  if (
    redacted !== null &&
    typeof redacted === "object" &&
    !Array.isArray(redacted)
  ) {
    return redacted as Record<string, unknown>;
  }
  return null;
}

const MAX_PERSISTED_LOGS = 200;

function redactExecutionLogs(
  logs: readonly PlaybookExecutionLog[],
): PlaybookExecutionLog[] {
  return logs.slice(-MAX_PERSISTED_LOGS).map((entry) => ({
    timestamp: entry.timestamp,
    level: entry.level,
    message:
      entry.message.length > 2048
        ? `${entry.message.slice(0, 2048)}...[TRUNCATED]`
        : entry.message,
    ...(entry.data !== undefined ? { data: redactPayload(entry.data) } : {}),
  }));
}
